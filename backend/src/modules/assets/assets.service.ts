import type { Prisma, Procurement } from '@prisma/client';
import { parseControlNumber } from '../../adapters/pncp.adapter';
import { prisma } from '../../database/prisma';
import { pncpGet } from '../../lib/portal/pncp-client';
import { type JsonFetcher, isRecord, num, str } from '../integrations/http-json';
import { classifyAsset } from './asset-classifier';

/**
 * Registros documentados de veículos, máquinas e equipamentos.
 *
 * Fonte: licitações e contratos do PNCP já coletados; para compras, os itens
 * e o resultado (quantidade, valor homologado, vencedor). Não é a frota: não
 * há base nacional que a publique.
 */

export const PNCP_ITEMS_URL = 'https://pncp.gov.br/api/pncp/v1/orgaos';
const MAX_ITEM_LOOKUPS = 40; // licitações detalhadas por execução
const ITEMS_PAGE_SIZE = 100;

/** Compra revogada/anulada ou item sem vencedor não virou bem nenhum. */
const NOT_EFFECTIVE = /revogad|anulad|cancelad|desert|fracassad/i;

type RecordInput = Omit<Prisma.PublicAssetRecordUncheckedCreateInput, 'municipalityId' | 'collectedAt'>;

export interface AssetsSyncResult {
  records: number;
  acquisitions: number;
  /** Compras cujos itens a fonte não entregou ou que ficaram para a próxima execução. */
  withoutItems: number;
}

export async function syncAssetRecords(
  municipalityId: string,
  fetcher: JsonFetcher = pncpGet
): Promise<AssetsSyncResult> {
  const [procurements, contracts, known] = await Promise.all([
    prisma.procurement.findMany({
      // O portal do município repete as mesmas compras: usar os dois contaria em dobro.
      where: { municipalityId, externalId: { startsWith: 'PNCP:' } },
      orderBy: { publicationDate: 'desc' },
      include: { contracts: { where: { isRevenue: false }, select: { supplier: { select: { name: true } } } } },
    }),
    prisma.contract.findMany({
      where: { municipalityId, isRevenue: false, procurementId: null },
      include: { supplier: { select: { name: true } } },
    }),
    prisma.publicAssetRecord.findMany({
      where: { municipalityId, externalId: { contains: '#' } },
      select: { procurementId: true, externalId: true, collectedAt: true },
    }),
  ]);
  const detailedAt = new Map(known.map((k) => [k.externalId.split('#')[0], k.collectedAt]));

  const keep = new Set<string>();
  let lookups = 0;
  let withoutItems = 0;
  let acquisitions = 0;

  const save = async (record: RecordInput) => {
    keep.add(record.externalId);
    if (record.nature === 'acquisition') acquisitions++;
    const data = { ...record, collectedAt: new Date() };
    await prisma.publicAssetRecord.upsert({
      where: { municipalityId_externalId: { municipalityId, externalId: record.externalId } },
      update: data,
      create: { ...data, municipalityId },
    });
  };

  for (const procurement of procurements) {
    if (NOT_EFFECTIVE.test(procurement.status ?? '')) continue;
    const found = classifyAsset(procurement.object, procurement.modality);
    if (!found || (procurement.isRevenue && found.nature !== 'disposal')) continue;
    const base = procurementRecord(procurement, found);

    if (found.nature === 'acquisition') {
      const lastDetail = detailedAt.get(base.externalId);
      if (lastDetail && lastDetail >= sourceUpdatedAt(procurement)) {
        for (const k of known) {
          if (k.externalId.startsWith(`${base.externalId}#`)) {
            keep.add(k.externalId);
            acquisitions++;
          }
        }
        continue;
      }
      const items =
        lookups < MAX_ITEM_LOOKUPS ? await fetchItems(procurement, fetcher).catch(() => null) : null;
      lookups++;
      const itemRecords = items ? await toItemRecords(base, items, procurement, fetcher) : [];
      if (itemRecords.length > 0) {
        for (const record of itemRecords) await save(record);
        continue;
      }
      if (!items) withoutItems++;
    }
    await save(base);
  }

  // Contratos sem licitação ligada: evita contar a mesma compra duas vezes.
  for (const contract of contracts) {
    const found = classifyAsset(contract.object);
    if (!found) continue;
    await save({
      ...found,
      contractId: contract.id,
      description: contract.object as string,
      totalValue: realValue(contract.currentValue) ?? realValue(contract.initialValue),
      valueKind: 'contracted',
      supplierName: contract.supplier?.name,
      organ: contract.organ,
      recordDate: contract.startDate,
      externalId: `contract:${contract.externalId ?? contract.id}`,
      sourceUrl: contract.sourceUrl,
    });
  }

  await prisma.publicAssetRecord.deleteMany({
    where: { municipalityId, externalId: { notIn: [...keep] } },
  });
  return { records: keep.size, acquisitions, withoutItems };
}

/**
 * Zero é "não informado". Em julgamento por maior desconto a fonte grava o
 * percentual no campo de valor (ex.: 56,02), que não é preço de nada.
 */
function realValue(value: Prisma.Decimal | number | null | undefined): number | null {
  const amount = Number(value ?? 0);
  return amount >= 100 ? amount : null;
}

type ProcurementWithSuppliers = Procurement & { contracts?: Array<{ supplier: { name: string } | null }> };

function procurementRecord(
  procurement: ProcurementWithSuppliers,
  found: NonNullable<ReturnType<typeof classifyAsset>>
): RecordInput {
  const raw = isRecord(procurement.rawData) ? procurement.rawData : {};
  const awarded = realValue(procurement.awardedValue);
  const estimated = realValue(procurement.estimatedValue);
  const suppliers = [...new Set((procurement.contracts ?? []).map((c) => c.supplier?.name).filter(Boolean))];
  return {
    ...found,
    procurementId: procurement.id,
    description: procurement.object as string,
    totalValue: awarded ?? estimated,
    valueKind: awarded ? 'awarded' : estimated ? 'estimated' : null,
    supplierName: suppliers.length > 0 ? suppliers.join('; ') : null,
    isPriceRegistration: raw.srp === true || /registro de precos?/i.test(plainText(procurement.object)),
    organ: procurement.organ,
    recordDate: procurement.publicationDate,
    externalId: `procurement:${procurement.externalId ?? procurement.id}`,
    sourceUrl: procurement.sourceUrl,
  };
}

/** Quando a fonte mudou o registro pela última vez (não quando o salvamos). */
function sourceUpdatedAt(procurement: Procurement): Date {
  const raw = isRecord(procurement.rawData) ? procurement.rawData : {};
  const date = new Date(str(raw.dataAtualizacaoGlobal) ?? str(raw.dataAtualizacao) ?? '');
  return Number.isNaN(date.getTime()) ? procurement.updatedAt : date;
}

const plainText = (text: string | null) => (text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

async function fetchItems(
  procurement: Procurement,
  fetcher: JsonFetcher
): Promise<Array<Record<string, unknown>> | null> {
  const url = itemsUrl(procurement);
  if (!url) return null;
  const items: Array<Record<string, unknown>> = [];
  for (let page = 1; page <= 10; page++) {
    const payload = await fetcher({ url, params: { pagina: page, tamanhoPagina: ITEMS_PAGE_SIZE } });
    const batch = Array.isArray(payload) ? payload.filter(isRecord) : [];
    items.push(...batch);
    if (batch.length < ITEMS_PAGE_SIZE) break;
  }
  return items;
}

function itemsUrl(procurement: Procurement): string | null {
  const control = parseControlNumber(procurement.externalId);
  if (control?.kind !== 'purchase') return null;
  return `${PNCP_ITEMS_URL}/${control.cnpj}/compras/${control.year}/${control.sequence}/itens`;
}

async function toItemRecords(
  base: RecordInput,
  items: Array<Record<string, unknown>>,
  procurement: Procurement,
  fetcher: JsonFetcher
): Promise<RecordInput[]> {
  const records: RecordInput[] = [];
  for (const item of items) {
    const description = str(item.descricao);
    const number = str(item.numeroItem);
    if (!description || !number) continue;
    if (NOT_EFFECTIVE.test(str(item.situacaoCompraItemNome) ?? '')) continue;
    // O item é mercadoria de uma compra: basta reconhecer o bem.
    const found = classifyAsset(`aquisicao de ${description}`);
    if (!found || found.nature !== 'acquisition') continue;
    const result =
      item.temResultado === true
        ? await fetcher({ url: `${itemsUrl(procurement)}/${number}/resultados` })
            .then((r) => (Array.isArray(r) ? r.filter(isRecord)[0] : undefined))
            .catch(() => undefined)
        : undefined;
    records.push({
      ...base,
      ...found,
      description,
      quantity: num(result?.quantidadeHomologada) ?? num(item.quantidade),
      unit: str(item.unidadeMedida),
      unitValue: num(result?.valorUnitarioHomologado) ?? num(item.valorUnitarioEstimado),
      totalValue: num(result?.valorTotalHomologado) ?? num(item.valorTotal),
      valueKind: result ? 'awarded' : 'estimated',
      supplierName: str(result?.nomeRazaoSocialFornecedor),
      externalId: `${base.externalId}#${number}`,
    });
  }
  return records;
}
