import { sanctionsPage } from '../intelligence/sanctions.service';
import { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma';
import { loadSpending, type YearSpending } from './spending';

/** Visão do município para o cidadão. Só lê o que já foi coletado. */

export async function findMunicipality(ref: string) {
  return prisma.municipality.findFirst({
    where: /^\d{7}$/.test(ref) ? { ibgeCode: ref } : { id: ref },
    select: {
      id: true, city: true, state: true, ibgeCode: true, population: true, populationYear: true,
      populationSource: true, transparencyPortalUrl: true, stateRef: { select: { name: true } },
    },
  });
}

/** Lista completa e leve da UF: a tela filtra sem ir ao servidor a cada letra. */
export async function listMunicipalities(uf: string) {
  return prisma.municipality.findMany({
    where: { state: uf, ibgeCode: { not: null } },
    select: { ibgeCode: true, city: true },
    orderBy: { city: 'asc' },
  });
}

export type CitizenMunicipality = NonNullable<Awaited<ReturnType<typeof findMunicipality>>>;

const perCapita = (value: number | null, population: number | null) =>
  value !== null && population ? Math.round((value / population) * 100) / 100 : null;

function headline(year: YearSpending, population: number | null) {
  const total = year.totals.paid ?? year.totals.settled;
  return {
    year: year.year,
    complete: year.complete,
    untilMonth: year.untilMonth,
    total,
    stage: year.totals.paid !== null ? ('paid' as const) : ('settled' as const),
    perCapita: perCapita(total, population),
  };
}

export async function getSpending(municipality: CitizenMunicipality, requested?: number) {
  const years = await loadSpending(municipality.id);
  const selected = requested ? years.find((y) => y.year === requested) : years[0];
  return {
    years: years.map((y) => ({ year: y.year, complete: y.complete, untilMonth: y.untilMonth })),
    selected: selected
      ? { ...selected, perCapita: perCapita(selected.totals.paid ?? selected.totals.settled, municipality.population) }
      : null,
    history: years.map((y) => headline(y, municipality.population)).reverse(),
  };
}

export type Availability =
  | 'available'
  | 'not_collected'
  | 'not_published'
  | 'source_error'
  | 'no_national_source';

interface ThemeInput {
  key: string;
  label: string;
  records: number;
  lastCollectedAt: Date | null;
  source: { name: string; url: string } | null;
  step?: string;
  noSourceReason?: string;
}

/** Diz ao cidadão por que um tema está vazio, em vez de mostrar zero. */
export function themeAvailability(
  theme: ThemeInput,
  steps: Map<string, { status: string; detail: string | null }>
) {
  const step = theme.step ? steps.get(theme.step) : undefined;
  let status: Availability;
  let reason: string | null = null;
  if (theme.records > 0) {
    status = 'available';
    if (step?.status === 'failed') {
      reason = 'A última atualização falhou; os dados mostrados são da coleta anterior.';
    } else if (step?.status === 'unavailable') reason = step.detail;
  } else if (theme.noSourceReason) {
    status = 'no_national_source';
    reason = theme.noSourceReason;
  } else if (!step || step.status === 'pending' || step.status === 'running') {
    status = 'not_collected';
    reason = 'Ainda não buscamos esta informação para o município.';
  } else if (step.status === 'failed') {
    status = 'source_error';
    reason = 'A fonte oficial não respondeu na última tentativa.';
  } else {
    status = 'not_published';
    reason = 'Consultamos a fonte oficial e ela não tem registro deste município no período.';
  }
  return {
    key: theme.key, label: theme.label, status, reason, records: theme.records,
    lastCollectedAt: theme.lastCollectedAt, source: theme.source,
  };
}

export async function getOverview(municipality: CitizenMunicipality) {
  const where = { municipalityId: municipality.id };
  const [site, years, procurements, contracts, revenueContracts, suppliers, payments, payroll, officials, assets, fiscal, sanctions, run] =
    await Promise.all([
      prisma.territorialSource.findFirst({
        where: { ...where, kind: 'prefeitura_site', status: { notIn: ['pending_validation', 'nonexistent', 'unavailable'] } },
        select: { url: true },
      }),
      loadSpending(municipality.id),
      prisma.procurement.aggregate({ where, _count: true, _max: { collectedAt: true } }),
      prisma.contract.aggregate({
        where: { ...where, isRevenue: false },
        _count: true, _sum: { currentValue: true }, _max: { collectedAt: true },
      }),
      prisma.contract.count({ where: { ...where, isRevenue: true } }),
      prisma.contract.findMany({
        where: { ...where, isRevenue: false, supplierId: { not: null } },
        distinct: ['supplierId'], select: { supplierId: true },
      }),
      prisma.payment.aggregate({ where, _count: true, _max: { collectedAt: true } }),
      prisma.payrollEntry.aggregate({ where, _count: true, _max: { collectedAt: true } }),
      prisma.electedOfficial.aggregate({ where, _count: true, _max: { collectedAt: true } }),
      prisma.publicAssetRecord.aggregate({ where, _count: true, _max: { collectedAt: true } }),
      prisma.fiscalReport.aggregate({ where, _count: true, _max: { collectedAt: true } }),
      prisma.supplierSanction.aggregate({ _count: true, _max: { collectedAt: true } }),
      prisma.mappingRun.findFirst({
        where, orderBy: { createdAt: 'desc' },
        select: { status: true, finishedAt: true, steps: { select: { key: true, status: true, detail: true } } },
      }),
    ]);

  const steps = new Map((run?.steps ?? []).map((s) => [s.key, s]));
  const pncp = { name: 'PNCP — Portal Nacional de Contratações Públicas', url: 'https://pncp.gov.br/app/editais' };
  const siconfi = { name: 'SICONFI — Tesouro Nacional', url: 'https://siconfi.tesouro.gov.br' };
  const themes: ThemeInput[] = [
    { key: 'spending', label: 'Gastos do município', records: fiscal._count, lastCollectedAt: fiscal._max.collectedAt, source: siconfi, step: 'siconfi' },
    { key: 'contracts', label: 'Contratos e fornecedores', records: contracts._count + revenueContracts, lastCollectedAt: contracts._max.collectedAt, source: pncp, step: 'collection' },
    { key: 'procurements', label: 'Licitações', records: procurements._count, lastCollectedAt: procurements._max.collectedAt, source: pncp, step: 'collection' },
    { key: 'officials', label: 'Políticos eleitos', records: officials._count, lastCollectedAt: officials._max.collectedAt, source: { name: 'TSE — Dados Abertos', url: 'https://dadosabertos.tse.jus.br' }, step: 'officials' },
    { key: 'assets', label: 'Compras de veículos, máquinas e equipamentos', records: assets._count, lastCollectedAt: assets._max.collectedAt, source: pncp, step: 'assets' },
    {
      key: 'fleet', label: 'Lista completa da frota', records: 0, lastCollectedAt: null, source: null,
      noSourceReason: 'Não existe base nacional com a frota de cada município. Mostramos o valor declarado dos bens e as compras documentadas. A lista completa pode ser pedida à prefeitura pela Lei de Acesso à Informação.',
    },
    { key: 'sanctions', label: 'Empresas punidas (CEIS e CNEP), em todo o país', records: sanctions._count, lastCollectedAt: sanctions._max.collectedAt, source: { name: 'CGU — Portal da Transparência', url: sanctionsPage('CEIS') } },
    {
      key: 'secretaries', label: 'Secretários municipais', records: 0, lastCollectedAt: null, source: null,
      noSourceReason: 'Secretários são nomeados pela prefeitura e não existe lista nacional. O nome de cada um sai no site ou no diário oficial do município.',
    },
    {
      key: 'payments', label: 'Pagamento por pagamento', records: payments._count, lastCollectedAt: payments._max.collectedAt, source: null,
      noSourceReason: 'Cada pagamento é publicado só no portal do próprio município; não há base nacional. Mostramos o total pago por área, declarado ao Tesouro.',
    },
    {
      key: 'payroll', label: 'Salário de cada servidor', records: payroll._count, lastCollectedAt: payroll._max.collectedAt, source: null,
      noSourceReason: 'Salários individuais são publicados só no portal do próprio município. Mostramos o total gasto com pessoal, declarado ao Tesouro.',
    },
  ];

  return {
    municipality: {
      ...municipality, stateRef: undefined,
      officialSiteUrl: municipality.transparencyPortalUrl ?? site?.url ?? null,
      stateName: municipality.stateRef?.name ?? municipality.state },
    spending: years[0]
      ? { ...headline(years[0], municipality.population), areaStage: years[0].areaStage, topAreas: years[0].areas.slice(0, 5) }
      : null,
    contracts: {
      count: contracts._count,
      total: contracts._sum.currentValue === null ? null : Number(contracts._sum.currentValue),
      suppliers: suppliers.length,
    },
    procurements: { count: procurements._count },
    officials: { count: officials._count },
    assets: { count: assets._count },
    lastUpdate: { status: run?.status ?? null, finishedAt: run?.finishedAt ?? null },
    themes: themes.map((theme) => themeAvailability(theme, steps)),
  };
}

const yearRange = (year?: number) =>
  year ? { startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } } : {};

export async function getOrgans(municipalityId: string, year?: number) {
  const groups = await prisma.contract.groupBy({
    by: ['organ'],
    where: { municipalityId, isRevenue: false, ...yearRange(year) },
    _count: true, _sum: { currentValue: true },
    orderBy: { _sum: { currentValue: 'desc' } },
  });
  return groups
    .map((g) => ({ organ: g.organ, contracts: g._count, total: Number(g._sum.currentValue ?? 0) }))
    .sort((a, b) => b.total - a.total);
}

export async function getSuppliers(
  municipalityId: string,
  { page = 1, limit = 20, ...options }: { year?: number; search?: string; page?: number; limit?: number }
) {
  const where: Prisma.ContractWhereInput = {
    municipalityId, isRevenue: false, supplierId: { not: null }, ...yearRange(options.year),
    ...(options.search && { supplier: { name: { contains: options.search, mode: 'insensitive' } } }),
  };
  const [groups, all] = await Promise.all([
    prisma.contract.groupBy({ by: ['supplierId'], where, _count: true, _sum: { currentValue: true } }),
    prisma.contract.aggregate({ where, _sum: { currentValue: true } }),
  ]);
  const total = Number(all._sum.currentValue ?? 0);
  const ranked = groups
    .map((g) => ({ id: g.supplierId as string, contracts: g._count, total: Number(g._sum.currentValue ?? 0) }))
    .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));
  const slice = ranked.slice((page - 1) * limit, page * limit);
  const names = new Map(
    (
      await prisma.supplier.findMany({
        where: { id: { in: slice.map((s) => s.id) } },
        select: { id: true, name: true, document: true },
      })
    ).map((s) => [s.id, s])
  );
  const sanctions = await activeSanctions([...names.values()].map((s) => s.document));
  return {
    items: slice.map((s) => ({
      ...s, name: names.get(s.id)?.name ?? '', document: names.get(s.id)?.document ?? null,
      sanctions: sanctions.get(names.get(s.id)?.document ?? '') ?? [],
      percent: total > 0 ? Math.round((s.total / total) * 1000) / 10 : 0,
    })),
    count: ranked.length,
    total,
  };
}

async function activeSanctions(documents: Array<string | null>) {
  const today = new Date(new Date().toISOString().slice(0, 10));
  const rows = await prisma.supplierSanction.findMany({
    where: {
      document: { in: documents.filter((d): d is string => d?.length === 14) },
      OR: [{ endDate: null }, { endDate: { gte: today } }],
    },
    orderBy: { startDate: 'desc' },
  });
  const byDocument = new Map<string, Array<Record<string, unknown>>>();
  for (const { document, registry, sanctionType, organ, startDate, endDate, sourceUrl, rawData } of rows) {
    const scope = (rawData as { scope?: string | null } | null)?.scope ?? null;
    byDocument.set(document, [...(byDocument.get(document) ?? []), { registry, type: sanctionType, organ, startDate, endDate, scope, sourceUrl }]);
  }
  return byDocument;
}

/** Eleição suplementar substitui a chapa anterior da prefeitura. */
export function currentElected<T extends { office: string; electionDate: Date | null }>(officials: T[]): T[] {
  const executive = (o: T) => o.office === 'prefeito' || o.office === 'vice_prefeito';
  const latest = Math.max(0, ...officials.filter(executive).map((o) => o.electionDate?.getTime() ?? 0));
  return officials.filter((o) => !executive(o) || (o.electionDate?.getTime() ?? 0) === latest);
}

export async function getOfficials(municipality: CitizenMunicipality) {
  const [elected, years] = await Promise.all([
    prisma.electedOfficial.findMany({
      where: { municipalityId: municipality.id },
      select: {
        id: true, name: true, ballotName: true, office: true, party: true, electionYear: true,
        electionDate: true, electionType: true, result: true, termStartYear: true, termEndYear: true,
        sourceUrl: true, collectedAt: true,
      },
      orderBy: [{ electionYear: 'desc' }, { electionDate: 'desc' }, { ballotName: 'asc' }],
    }),
    loadSpending(municipality.id),
  ]);
  const officials = currentElected(elected);
  const byElection = officials.find((o) => o.office === 'prefeito' && /suplementar/i.test(o.electionType ?? ''));
  const term = officials[0] ? { start: officials[0].termStartYear, end: officials[0].termEndYear } : null;
  const inTerm = term ? years.filter((y) => y.year >= term.start && y.year <= term.end).reverse() : [];
  const legislative = (y: YearSpending) => y.areas.find((a) => a.key === '01')?.value ?? null;
  return {
    term,
    branches: [
      {
        key: 'executive', label: 'Prefeitura', role: 'Prepara o orçamento, contrata e executa os gastos.',
        officials: officials.filter((o) => o.office === 'prefeito' || o.office === 'vice_prefeito'),
        spending: inTerm.map((y) => {
          const h = headline(y, null);
          return { year: y.year, untilMonth: y.untilMonth, stage: h.stage, total: h.total };
        }),
        spendingLabel: 'Total gasto pelo município durante o mandato',
      },
      {
        key: 'legislative', label: 'Câmara Municipal', role: 'Aprova o orçamento e fiscaliza a prefeitura.',
        officials: officials.filter((o) => o.office === 'vereador'),
        spending: inTerm.map((y) => ({ year: y.year, untilMonth: y.untilMonth, stage: y.areaStage, total: legislative(y) })),
        spendingLabel: 'Gasto com a Câmara durante o mandato',
      },
    ],
    byElectionDate: byElection?.electionDate ?? null,
    notice:
      'A lista mostra quem venceu a eleição mais recente, segundo o TSE. Pode ter havido afastamento, renúncia ou posse de suplente depois; confirme no site do município. ' +
      'Os valores são do órgão no período do mandato e não indicam que a pessoa autorizou cada gasto.',
  };
}

export async function getAssets(
  municipality: CitizenMunicipality,
  { page = 1, limit = 20, nature }: { nature?: string; page?: number; limit?: number }
) {
  const base = { municipalityId: municipality.id };
  const where = { ...base, ...(nature && { nature }) };
  const [items, total, byNature, years] = await Promise.all([
    prisma.publicAssetRecord.findMany({
      where,
      select: {
        id: true, nature: true, assetType: true, description: true, quantity: true, unit: true,
        unitValue: true, totalValue: true, valueKind: true, isPriceRegistration: true, supplierName: true,
        organ: true, recordDate: true, matchedTerm: true, sourceUrl: true, collectedAt: true,
      },
      orderBy: [{ recordDate: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.publicAssetRecord.count({ where }),
    prisma.publicAssetRecord.groupBy({ by: ['nature'], where: base, _count: true }),
    loadSpending(municipality.id),
  ]);
  const declared = years.find((y) => y.assets?.movable != null || y.assets?.realEstate != null);
  return {
    declared: declared ? { year: declared.year, ...declared.assets, source: declared.source } : null,
    equipmentSpending: years
      .filter((y) => y.equipment !== null)
      .map((y) => ({ year: y.year, total: y.equipment as number }))
      .reverse(),
    byNature: Object.fromEntries(byNature.map((n) => [n.nature, n._count])),
    items,
    total,
  };
}

export async function getCoverage() {
  return prisma.$queryRaw<Array<{ uf: string; name: string; municipalities: number; withSpending: number; withContracts: number }>>`
    SELECT s.uf, s.name, count(m.id)::int AS municipalities,
           count(m.id) FILTER (WHERE EXISTS (SELECT 1 FROM fiscal_reports f WHERE f."municipalityId" = m.id))::int AS "withSpending",
           count(m.id) FILTER (WHERE EXISTS (SELECT 1 FROM contracts c WHERE c."municipalityId" = m.id))::int AS "withContracts"
      FROM states s LEFT JOIN municipalities m ON m."stateId" = s.id
     GROUP BY s.uf, s.name ORDER BY s.name`;
}
