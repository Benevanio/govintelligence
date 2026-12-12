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
  reportId: string;
  entries: number;
  changes: number;
  sourceUrl: string;
}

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
  const payload = await fetcher({ url, params });
  const items = parseOrdsItems(payload).map(mapSiconfiEntry);
  const query = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  const sourceUrl = `${url}?${query}`;

  const existingReport = await prisma.fiscalReport.findFirst({
    where: {
      municipalityId: args.municipalityId,
      type: args.type,
      year: args.year,
      period: args.period ?? null,
      power: args.power ?? null,
    },
    include: { entries: true },
  });

  const report = existingReport
    ? await prisma.fiscalReport.update({
        where: { id: existingReport.id },
        data: { sourceUrl, collectedAt: new Date() },
      })
    : await prisma.fiscalReport.create({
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

  const existingByKey = new Map<string, Record<string, unknown>>(
    ((existingReport?.entries ?? []) as Array<Record<string, unknown>>).map((e) => [
      entryKey(e),
      e,
    ])
  );
  let changes = 0;
  for (const entry of items) {
    const existing = existingByKey.get(entryKey(entry as unknown as Record<string, unknown>));
    if (existing) {
      const diff = diffFields(existing, entry as unknown as Record<string, unknown>, ['value', 'account']);
      changes += await recordChangeEvents({
        municipalityId: args.municipalityId,
        entityType: 'fiscal_entry',
        entityId: existing.id as string,
        externalId: `${args.type}:${args.year}:${args.period ?? ''}:${entry.accountCode ?? ''}`,
        source: 'SICONFI',
        changes: diff,
      });
      await prisma.fiscalEntry.update({
        where: { id: existing.id as string },
        data: { ...entry, rawData: entry.rawData as never },
      });
    } else {
      await prisma.fiscalEntry.create({
        data: { ...entry, reportId: report.id, rawData: entry.rawData as never },
      });
    }
  }

  return { reportId: report.id, entries: items.length, changes, sourceUrl };
}

function entryKey(entry: Record<string, unknown>): string {
  return [entry.annex ?? '', entry.accountCode ?? '', entry.column ?? ''].join('|');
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
