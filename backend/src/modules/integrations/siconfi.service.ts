import { prisma } from '../../database/prisma';
import { diffFields, recordChangeEvents } from '../change-events/change-events';
import { JsonFetcher, isRecord, makeJsonFetcher, num, str } from './http-json';

/**
 * Coletor SICONFI (Tesouro Nacional) — dados fiscais municipais.
 *
 * Validado ao vivo em 2026-12-12: /entes responde 200 (5.598 entes;
 * Porto da Folha pop. 27.348); RREO 2026 período 5 e DCA 2025 com itens
 * reais; RGF exige co_poder (ex.: E = Executivo).
 *
 *   Base: https://apidatalake.tesouro.gov.br/ords/siconfi/tt
 *   GET /entes
 *   GET /rreo?an_exercicio=2026&nr_periodo=5&co_tipo_demonstrativo=RREO&id_ente=2805604
 *   GET /rgf?an_exercicio=2025&nr_periodo=3&co_tipo_demonstrativo=RGF&co_poder=E&id_ente=2805604
 *   GET /dca?an_exercicio=2025&id_ente=2805604
 *
 * Resposta ORDS: { items: [...], hasMore, limit, offset, count }.
 */

export const SICONFI_BASE_URL = 'https://apidatalake.tesouro.gov.br/ords/siconfi/tt';

export type FiscalReportType = 'RREO' | 'RGF' | 'DCA';

export interface FiscalEntryData {
  annex?: string;
  accountCode?: string;
  account?: string;
  column?: string;
  label?: string;
  value?: number;
  rawData: Record<string, unknown>;
}

export function siconfiReportUrl(type: FiscalReportType): string {
  return `${SICONFI_BASE_URL}/${type.toLowerCase()}`;
}

export function siconfiReportParams(args: {
  type: FiscalReportType;
  year: number;
  period?: number;
  power?: string;
  ibgeCode: string;
}): Record<string, string | number> {
  const params: Record<string, string | number> = {
    an_exercicio: args.year,
    id_ente: args.ibgeCode,
  };
  if (args.type !== 'DCA') {
    if (!args.period) throw new Error(`${args.type} exige período (nr_periodo).`);
    params.nr_periodo = args.period;
    params.co_tipo_demonstrativo = args.type;
  }
  if (args.type === 'RGF') {
    if (!args.power) throw new Error('RGF exige co_poder (ex.: E, L, J).');
    params.co_poder = args.power;
  }
  return params;
}

/** Itens do envelope ORDS; payload inesperado vira lista vazia, nunca dado inventado. */
export function parseOrdsItems(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload.filter(isRecord);
  if (isRecord(payload) && Array.isArray(payload.items)) return payload.items.filter(isRecord);
  return [];
}

export function mapSiconfiEntry(item: Record<string, unknown>): FiscalEntryData {
  return {
    annex: str(item.anexo),
    accountCode: str(item.cod_conta) ?? str(item.codigo_conta),
    account: str(item.conta),
    column: str(item.coluna),
    label: str(item.rotulo),
    value: num(item.valor),
    rawData: item,
  };
}

export interface SiconfiCollectResult {
  /** null quando a fonte ainda não publicou o relatório pedido. */
  reportId: string | null;
  entries: number;
  changes: number;
  sourceUrl: string;
}

const INSERT_CHUNK = 1000;

export async function collectSiconfiReport(
  args: {
    municipalityId: string;
    ibgeCode: string;
    type: FiscalReportType;
    year: number;
    period?: number;
    power?: string;
  },
  fetcher: JsonFetcher = makeJsonFetcher('SICONFI')
): Promise<SiconfiCollectResult> {
  const url = siconfiReportUrl(args.type);
  const params = siconfiReportParams(args);
  const items = dedupeEntries(parseOrdsItems(await fetcher({ url, params })).map(mapSiconfiEntry));
  const query = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const sourceUrl = `${url}?${query}`;

  // Resposta vazia = não publicado. Não cria relatório nem apaga o existente.
  if (items.length === 0) return { reportId: null, entries: 0, changes: 0, sourceUrl };

  const existing = await prisma.fiscalReport.findFirst({
    where: {
      municipalityId: args.municipalityId,
      type: args.type,
      year: args.year,
      period: args.period ?? null,
      power: args.power ?? null,
    },
    include: { entries: true },
  });
  const previous = new Map(
    (existing?.entries ?? []).map((e) => [entryKey(e as unknown as Record<string, unknown>), e])
  );

  // O relatório é publicado inteiro pela fonte: a troca é do conjunto, numa
  // transação, para nunca expor relatório pela metade.
  const reportId = await prisma.$transaction(
    async (tx) => {
      const report = existing
        ? await tx.fiscalReport.update({
            where: { id: existing.id },
            data: { sourceUrl, collectedAt: new Date() },
          })
        : await tx.fiscalReport.create({
            data: {
              municipalityId: args.municipalityId,
              type: args.type,
              year: args.year,
              period: args.period ?? null,
              power: args.power ?? null,
              sourceUrl,
              collectedAt: new Date(),
            },
          });
      await tx.fiscalEntry.deleteMany({ where: { reportId: report.id } });
      for (let i = 0; i < items.length; i += INSERT_CHUNK) {
        await tx.fiscalEntry.createMany({
          data: items.slice(i, i + INSERT_CHUNK).map((entry) => ({
            ...entry,
            reportId: report.id,
            rawData: entry.rawData as never,
          })),
        });
      }
      return report.id;
    },
    { timeout: 60_000 }
  );

  let changes = 0;
  for (const entry of items) {
    const before = previous.get(entryKey(entry as unknown as Record<string, unknown>));
    if (!before) continue;
    const diff = diffFields(
      before as unknown as Record<string, unknown>,
      entry as unknown as Record<string, unknown>,
      ['value']
    );
    if (diff.length === 0) continue;
    changes += await recordChangeEvents({
      municipalityId: args.municipalityId,
      entityType: 'fiscal_entry',
      entityId: reportId,
      externalId: [args.type, args.year, args.period ?? '', entry.annex, entry.account, entry.column].join(':'),
      source: 'SICONFI',
      changes: diff,
    });
  }

  return { reportId, entries: items.length, changes, sourceUrl };
}

/**
 * `cod_conta` sozinho não identifica a linha: no RREO Anexo 02 todas as
 * funções usam RREO2TotalDespesas. Conta e rótulo fazem parte da chave.
 */
export function entryKey(entry: Record<string, unknown>): string {
  return ['annex', 'accountCode', 'column', 'account', 'label'].map((k) => entry[k] ?? '').join('|');
}

function dedupeEntries(entries: FiscalEntryData[]): FiscalEntryData[] {
  const byKey = new Map<string, FiscalEntryData>();
  for (const entry of entries) byKey.set(entryKey(entry as unknown as Record<string, unknown>), entry);
  return [...byKey.values()];
}

/**
 * RREO mais recente publicado no exercício: tenta do bimestre `fromPeriod`
 * para trás, porque o bimestre em curso ainda não foi entregue.
 */
export async function collectLatestRreo(
  args: { municipalityId: string; ibgeCode: string; year: number; fromPeriod: number },
  collect: typeof collectSiconfiReport = collectSiconfiReport
): Promise<(SiconfiCollectResult & { period: number }) | null> {
  for (let period = Math.min(6, args.fromPeriod); period >= 1; period--) {
    const result = await collect({
      municipalityId: args.municipalityId, ibgeCode: args.ibgeCode, type: 'RREO', year: args.year, period,
    });
    if (result.entries > 0) return { ...result, period };
  }
  return null;
}

/**
 * CNPJ da prefeitura a partir da lista de entes do Tesouro. O IBGE não
 * publica CNPJ, e sem ele não há como consultar contratos no PNCP. Uma
 * chamada resolve todos os municípios; cadastro manual nunca é sobrescrito.
 */
export async function fillMunicipalityCnpjs(
  fetcher: JsonFetcher = makeJsonFetcher('SICONFI')
): Promise<number> {
  const entes = parseOrdsItems(await fetcher({ url: `${SICONFI_BASE_URL}/entes` }))
    .map((e) => ({ ibge: str(e.cod_ibge), cnpj: str(e.cnpj)?.replace(/\D/g, '').padStart(14, '0') }))
    .filter((e): e is { ibge: string; cnpj: string } => !!e.ibge && e.ibge.length === 7 && e.cnpj?.length === 14);
  if (entes.length === 0) return 0;
  return prisma.$executeRaw`
    UPDATE "municipalities" m SET "cnpj" = e.cnpj
      FROM unnest(${entes.map((e) => e.ibge)}::text[], ${entes.map((e) => e.cnpj)}::text[]) AS e(ibge, cnpj)
     WHERE m."ibgeCode" = e.ibge AND (m."cnpj" IS NULL OR m."cnpj" = '')`;
}

/** Ente no SICONFI pelo código IBGE (confere CNPJ/população declarados). */
export async function fetchSiconfiEnte(
  ibgeCode: string,
  fetcher: JsonFetcher = makeJsonFetcher('SICONFI')
): Promise<Record<string, unknown> | null> {
  const payload = await fetcher({ url: `${SICONFI_BASE_URL}/entes` });
  const items = parseOrdsItems(payload);
  return items.find((item) => str(item.cod_ibge) === ibgeCode) ?? null;
}
