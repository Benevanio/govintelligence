import { prisma } from '../../database/prisma';
import { AREAS, NATURE_GROUPS, areaCode } from './vocabulary';

/**
 * Gasto do município a partir do que ele declarou ao Tesouro (SICONFI).
 * Regras em docs/specs/002-experiencia-cidada (RN1 a RN3).
 */

export interface FiscalLine {
  annex: string | null;
  accountCode: string | null;
  account: string | null;
  column: string | null;
  label: string | null;
  value: number;
}

export interface SpendingReport {
  type: string;
  year: number;
  period: number | null;
  sourceUrl: string | null;
  collectedAt: Date | null;
  lines: FiscalLine[];
}

export interface SpendingItem {
  key: string;
  label: string;
  officialName?: string;
  description: string;
  value: number;
  percent: number;
  children?: Array<{ label: string; value: number }>;
}

export interface YearSpending {
  year: number;
  complete: boolean;
  /** Mês final coberto (12 = ano fechado). */
  untilMonth: number;
  totals: { paid: number | null; settled: number | null; committed: number | null };
  /** Estágio usado nas áreas: pago (ano fechado) ou liquidado (em andamento). */
  areaStage: 'paid' | 'settled';
  areas: SpendingItem[];
  natures: SpendingItem[] | null;
  assets: { movable: number | null; realEstate: number | null } | null;
  equipment: number | null;
  source: { report: string; url: string | null; collectedAt: Date | null };
}

const round = (value: number) => Math.round(value * 100) / 100;
const INTRA = /^despesas \(?intra/i;

function find(lines: FiscalLine[], test: (line: FiscalLine) => boolean): number | null {
  return lines.find(test)?.value ?? null;
}

function toItems(rows: Array<Omit<SpendingItem, 'percent'>>): SpendingItem[] {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return rows
    .filter((row) => row.value > 0)
    .map((row) => ({ ...row, value: round(row.value), percent: total > 0 ? round((row.value / total) * 100) : 0 }))
    .sort((a, b) => b.value - a.value);
}

/** Ano fechado: Declaração de Contas Anuais. */
export function spendingFromDca(report: SpendingReport): YearSpending | null {
  const byArea = report.lines.filter((l) => l.annex === 'DCA-Anexo I-E');
  const stage = (column: string) => byArea.filter((l) => l.column === column);
  const total = (column: string) =>
    find(stage(column), (l) => /^despesas exceto intra/i.test(l.account ?? ''));
  const paid = total('Despesas Pagas');
  if (paid === null) return null;

  const paidLines = stage('Despesas Pagas');
  const areas = paidLines.flatMap((line) => {
    const account = line.account ?? '';
    const code = areaCode(account);
    if (!code) return [];
    const children = paidLines
      .filter((l) => l.account?.startsWith(`${code}.`) || l.account?.startsWith(`FU${code} - `))
      .map((l) => ({ label: (l.account ?? '').replace(/^(\d{2}\.\d{3}|FU\d{2}) - /, ''), value: round(l.value) }))
      .sort((a, b) => b.value - a.value);
    return [{
      key: code, label: AREAS[code].label, officialName: AREAS[code].name,
      description: AREAS[code].description, value: line.value, children,
    }];
  });

  const nature = new Map(
    report.lines
      .filter((l) => l.annex === 'DCA-Anexo I-D' && l.column === 'Despesas Pagas')
      .map((l) => [(l.accountCode ?? '').replace(/^D[OI]/, ''), l.value])
  );
  const amount = (code: string) => nature.get(`${code}${'.00'.repeat(6 - code.split('.').length)}`) ?? 0;
  const natures = nature.size
    ? toItems(
        NATURE_GROUPS.map(({ key, label, description, codes, minus = [] }) => ({
          key, label, description,
          value:
            codes.reduce((sum, code) => sum + amount(code), 0) -
            minus.reduce((sum, code) => sum + amount(code), 0),
        }))
      )
    : null;

  const asset = (code: string) =>
    find(report.lines, (l) => l.annex === 'DCA-Anexo I-AB' && l.accountCode === code);

  return {
    year: report.year,
    complete: true,
    untilMonth: 12,
    totals: { paid, settled: total('Despesas Liquidadas'), committed: total('Despesas Empenhadas') },
    areaStage: 'paid',
    areas: toItems(areas),
    natures,
    assets: { movable: asset('P1.2.3.1.0.00.00'), realEstate: asset('P1.2.3.2.0.00.00') },
    equipment: nature.size ? amount('4.4.90.52') : null,
    source: { report: 'Declaração de Contas Anuais (DCA)', url: report.sourceUrl, collectedAt: report.collectedAt },
  };
}

/** Ano em andamento: relatório bimestral. Só traz o liquidado por área. */
export function spendingFromRreo(report: SpendingReport): YearSpending | null {
  const annex1 = report.lines.filter(
    (l) => l.annex === 'RREO-Anexo 01' && l.accountCode === 'DespesasExcetoIntraOrcamentarias'
  );
  const total = (pattern: RegExp) => find(annex1, (l) => pattern.test(l.column ?? ''));
  const areaLines = report.lines.filter(
    (l) =>
      l.annex === 'RREO-Anexo 02' &&
      /^DESPESAS LIQUIDADAS ATÉ O BIMESTRE/i.test(l.column ?? '') &&
      !/Despesas Intra-/i.test(l.label ?? '')
  );
  const areas = areaLines.flatMap((line) => {
    const account = line.account ?? '';
    const code = INTRA.test(account) ? null : areaCode(account);
    return code
      ? [{ key: code, label: AREAS[code].label, officialName: AREAS[code].name, description: AREAS[code].description, value: line.value }]
      : [];
  });
  const paid = total(/^DESPESAS PAGAS ATÉ O BIMESTRE/i);
  const settled = total(/^DESPESAS LIQUIDADAS ATÉ O BIMESTRE/i);
  if (paid === null && settled === null && areas.length === 0) return null;
  return {
    year: report.year,
    complete: report.period === 6,
    untilMonth: (report.period ?? 6) * 2,
    totals: { paid, settled, committed: total(/^DESPESAS EMPENHADAS ATÉ O BIMESTRE/i) },
    areaStage: 'settled',
    areas: toItems(areas),
    natures: null,
    assets: null,
    equipment: null,
    source: {
      report: `Relatório Resumido da Execução Orçamentária (RREO), ${report.period}º bimestre`,
      url: report.sourceUrl,
      collectedAt: report.collectedAt,
    },
  };
}

/** Um registro por ano: DCA quando existe; senão o RREO mais recente. */
export function buildYears(reports: SpendingReport[]): YearSpending[] {
  const years = new Map<number, YearSpending>();
  const ordered = [...reports].sort((a, b) => (a.period ?? 99) - (b.period ?? 99));
  for (const report of ordered) {
    const built =
      report.type === 'DCA' ? spendingFromDca(report) : report.type === 'RREO' ? spendingFromRreo(report) : null;
    if (built) years.set(report.year, built);
  }
  return [...years.values()].sort((a, b) => b.year - a.year);
}

const CACHE_LIMIT = 300;
const cache = new Map<string, { version: string; years: Promise<YearSpending[]> }>();

/** São milhares de linhas por município, que só mudam quando há nova coleta. */
export async function loadSpending(municipalityId: string): Promise<YearSpending[]> {
  const latest = await prisma.fiscalReport.aggregate({
    where: { municipalityId },
    _count: true, _max: { collectedAt: true, updatedAt: true },
  });
  const version = [latest._count, latest._max.collectedAt?.getTime(), latest._max.updatedAt?.getTime()].join(':');
  const known = cache.get(municipalityId);
  if (known?.version === version) return known.years;

  const years = computeSpending(municipalityId);
  cache.delete(municipalityId);
  cache.set(municipalityId, { version, years });
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  years.catch(() => cache.delete(municipalityId));
  return years;
}

async function computeSpending(municipalityId: string): Promise<YearSpending[]> {
  const reports = await prisma.fiscalReport.findMany({
    where: { municipalityId, type: { in: ['DCA', 'RREO'] } },
    select: {
      type: true, year: true, period: true, sourceUrl: true, collectedAt: true,
      entries: {
        where: {
          OR: [
            { annex: { in: ['DCA-Anexo I-D', 'DCA-Anexo I-E'] } },
            { annex: 'DCA-Anexo I-AB', accountCode: { startsWith: 'P1.2.3' } },
            { annex: 'RREO-Anexo 01', accountCode: 'DespesasExcetoIntraOrcamentarias' },
            { annex: 'RREO-Anexo 02', column: { startsWith: 'DESPESAS LIQUIDADAS AT' } },
          ],
        },
        select: { annex: true, accountCode: true, account: true, column: true, label: true, value: true },
      },
    },
  });
  return buildYears(
    reports.map(({ entries, ...report }) => ({
      ...report,
      lines: entries.map((e) => ({ ...e, value: Number(e.value ?? 0) })),
    }))
  );
}
