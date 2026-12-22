import { env } from '../../config/env';
import { prisma } from '../../database/prisma';
import { tdb } from '../territorial/db';
import { enqueueDiscovery, runDiscoveryJob } from '../territorial/discovery';
import { recomputeCoverage } from '../territorial/coverage';
import { collectLatestRreo, collectSiconfiReport, fillMunicipalityCnpjs } from '../integrations/siconfi.service';
import { collectIbgeMunicipality } from '../integrations/ibge.service';
import { syncElectedOfficials, TSE_ELECTION_YEAR } from '../officials/tse.service';
import { syncAssetRecords } from '../assets/assets.service';
import { runApiHealthCheck } from '../catalog/api-health.service';
import { recalculateCorrelations } from '../intelligence/intelligence.service';
import { collectionQueue } from '../collections/collection.queue';
import { scrapeMunicipalitySources } from '../scraping/transparency-scraper';
import { ensureCatalogSeeded } from '../catalog/catalog.seed-data';

/**
 * "Mapeamento completo" do município: um botão, progresso passo a passo.
 *
 * Orquestra o que já existe — descoberta de fontes, coleta (portal + PNCP),
 * SICONFI, população IBGE, health checks das fontes nacionais, correlação
 * e matriz de cobertura. Cada etapa executa de verdade ou declara
 * indisponível/falhou com o motivo; nenhuma etapa é decorativa.
 *
 * Idempotente: uma execução ativa por município (clique repetido devolve a
 * mesma). Retomável: retry só reexecuta etapas que falharam/ficaram
 * indisponíveis; no boot, execuções pendentes/interrompidas voltam à fila.
 *
 * Público, sem login (Seção 19): qualquer visitante dispara. Anti-abuso
 * sem cadastro: cooldown por município após concluir, fila com teto de
 * execuções simultâneas (posição na fila declarada) e rate limit por IP
 * no plugin de auth. Operador logado (analyst+/admin) pode furar o
 * cooldown; visitante, não.
 */

export interface MappingCooldown {
  active: true;
  mappedAt: Date;
  nextAllowedAt: Date;
  retryAfterSeconds: number;
  message: string;
}

export interface StartMappingOptions {
  requestedById?: string;
  /** Só operador logado (analyst+/admin) fura o cooldown. */
  bypassCooldown?: boolean;
  cooldownMinutes?: number;
  now?: Date;
}

function cooldownFor(
  finishedAt: Date | null | undefined,
  opts: StartMappingOptions
): MappingCooldown | null {
  if (opts.bypassCooldown || !finishedAt) return null;
  const minutes = opts.cooldownMinutes ?? env.mapping.cooldownMinutes;
  if (minutes <= 0) return null;
  const now = opts.now ?? new Date();
  const nextAllowedAt = new Date(finishedAt.getTime() + minutes * 60_000);
  if (nextAllowedAt.getTime() <= now.getTime()) return null;
  const retryAfterSeconds = Math.ceil((nextAllowedAt.getTime() - now.getTime()) / 1000);
  const agoMinutes = Math.max(0, Math.round((now.getTime() - finishedAt.getTime()) / 60_000));
  return {
    active: true,
    mappedAt: finishedAt,
    nextAllowedAt,
    retryAfterSeconds,
    message:
      `Este município já foi mapeado há ${agoMinutes} min. ` +
      `Os dados abaixo são os mais recentes; um novo mapeamento pode ser ` +
      `iniciado a partir de ${nextAllowedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`,
  };
}

/** Primeiro o que responde às perguntas do cidadão; por último o que é técnico. */
export const MAPPING_STEPS = [
  { key: 'siconfi', label: 'Buscar os gastos declarados ao Tesouro Nacional' },
  { key: 'ibge_population', label: 'Atualizar a população (IBGE)' },
  { key: 'officials', label: 'Buscar os políticos eleitos (TSE)' },
  { key: 'collection', label: 'Buscar licitações e contratos (PNCP)' },
  { key: 'assets', label: 'Identificar compras de veículos, máquinas e equipamentos' },
  { key: 'correlation', label: 'Ligar contratos, licitações e fornecedores' },
  { key: 'discovery', label: 'Procurar sites oficiais do município' },
  { key: 'transparency_portal', label: 'Consultar o Portal da Transparência do município' },
  { key: 'health_checks', label: 'Verificar se as fontes estão no ar' },
  { key: 'coverage', label: 'Atualizar o nível de cobertura do município' },
] as const;

export type MappingStepKey = (typeof MAPPING_STEPS)[number]['key'];
export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'unavailable';

export interface StepOutcome {
  status: 'done' | 'unavailable';
  detail: string;
  result?: Record<string, unknown>;
}

export interface MunicipalityLite {
  id: string;
  city: string;
  state: string;
  ibgeCode: string | null;
  cnpj: string | null;
}

export interface MappingDeps {
  discovery(m: MunicipalityLite): Promise<StepOutcome>;
  collection(m: MunicipalityLite): Promise<StepOutcome>;
  transparencyPortal(m: MunicipalityLite): Promise<StepOutcome>;
  siconfi(m: MunicipalityLite): Promise<StepOutcome>;
  officials(m: MunicipalityLite): Promise<StepOutcome>;
  assets(m: MunicipalityLite): Promise<StepOutcome>;
  ibgePopulation(m: MunicipalityLite): Promise<StepOutcome>;
  healthChecks(m: MunicipalityLite): Promise<StepOutcome>;
  correlation(m: MunicipalityLite): Promise<StepOutcome>;
  coverage(m: MunicipalityLite): Promise<StepOutcome>;
}

const OFFICIALS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function discoveryStep(m: MunicipalityLite): Promise<StepOutcome> {
  const job = await enqueueDiscovery(m.id);
  const done = await runDiscoveryJob(String(job.id));
  const checkpoint = (done.checkpoint as Record<string, unknown> | undefined) ?? {};
  const last = (checkpoint.lastRun as Record<string, unknown> | undefined) ?? {};
  const identified = Number(last.identified ?? 0);
  const pendingValidation = Number(last.pendingValidation ?? 0);
  const providerNote = typeof checkpoint.providerNote === 'string' ? checkpoint.providerNote : undefined;
  return {
    status: 'done',
    detail:
      identified > 0
        ? `${identified} fonte(s) oficial(is) identificada(s)` +
          (pendingValidation > 0 ? `, ${pendingValidation} aguardando validação` : '') + '.'
        : 'Nenhuma fonte oficial identificada ainda — fonte não identificada, nada foi inventado.' +
          (providerNote ? ` ${providerNote}` : ''),
    result: { identified, pendingValidation },
  };
}

async function collectionStep(m: MunicipalityLite): Promise<StepOutcome> {
  // Sem CNPJ não há consulta de contratos no PNCP. Falha aqui não impede as licitações.
  if (!m.cnpj) await fillMunicipalityCnpjs().catch((err) => console.warn('[MAPPING] CNPJ não resolvido:', err));
  const now = new Date();
  const outcomes: StepOutcome[] = [];
  for (const year of [now.getFullYear(), now.getFullYear() - 1]) {
    const lastMonth = year === now.getFullYear() ? now.getMonth() + 1 : 12;
    outcomes.push((year < now.getFullYear() && (await recentCollection(m.id, year))) || (await collectYear(m, year, lastMonth)));
  }
  return { ...outcomes[0], detail: outcomes.map((o) => o.detail).join(' ') };
}

const CLOSED_YEAR_REFRESH_DAYS = 30;

/** Ano fechado muda pouco: se a última coleta foi completa e recente, não repete. */
async function recentCollection(municipalityId: string, year: number): Promise<StepOutcome | null> {
  const last = await prisma.collection.findFirst({
    where: {
      municipalityId, year, status: 'done', errorMessage: null, recordsError: 0, months: { equals: Array.from({ length: 12 }, (_, i) => i + 1) },
      finishedAt: { gte: new Date(Date.now() - CLOSED_YEAR_REFRESH_DAYS * 86_400_000) },
    },
    orderBy: { finishedAt: 'desc' },
  });
  if (!last?.finishedAt) return null;
  return {
    status: 'done',
    detail: `${year}: já buscado em ${last.finishedAt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}, ${last.recordsFound} licitações e contratos.`,
  };
}

async function collectYear(m: MunicipalityLite, year: number, lastMonth: number): Promise<StepOutcome> {
  const months = Array.from({ length: lastMonth }, (_, i) => i + 1);
  const collection = await prisma.collection.create({
    data: { municipalityId: m.id, year, months, status: 'pending', progress: 0 },
  });
  collectionQueue.add(collection.id);
  // A coleta roda no worker existente; aqui acompanhamos até terminar
  // (teto declarado de 60 min; capitais passam de 20) para o progresso ser real, não otimista.
  const deadline = Date.now() + 60 * 60 * 1000;
  for (;;) {
    const current = await prisma.collection.findUnique({ where: { id: collection.id } });
    if (!current) throw new Error('Coleta desapareceu durante o mapeamento.');
    if (current.status === 'done') {
      return {
        status: 'done',
        detail: `${year}: ${current.recordsFound} licitações e contratos encontrados, ${current.recordsNew} novos` +
          (current.recordsError > 0 ? `, ${current.recordsError} com erro` : '') + '.' +
          (current.errorMessage ? ` ${current.errorMessage}` : ''),
        result: {
          collectionId: collection.id,
          recordsFound: current.recordsFound,
          recordsNew: current.recordsNew,
          recordsUpdated: current.recordsUpdated,
          recordsError: current.recordsError,
        },
      };
    }
    if (current.status === 'error') {
      throw new Error(current.errorMessage ?? 'A coleta falhou sem detalhe registrado.');
    }
    if (Date.now() > deadline) {
      throw new Error('A coleta não terminou em 60 minutos (worker de coleta está rodando?). Ela continua na fila; tente retomar o mapeamento depois.');
    }
    await sleep(2000);
  }
}

async function transparencyPortalStep(m: MunicipalityLite): Promise<StepOutcome> {
  const r = await scrapeMunicipalitySources(m.id);
  const anyCollected = r.outcomes.some((o) => o.status === 'collected' || o.status === 'indexed');
  return {
    status: anyCollected ? 'done' : 'unavailable',
    detail: r.detail,
    result: {
      totalRecords: r.totalRecords,
      sources: r.outcomes.map((o) => ({ label: o.label, url: o.url, status: o.status, records: o.records })),
    },
  };
}

async function siconfiStep(m: MunicipalityLite): Promise<StepOutcome> {
  if (!m.ibgeCode) {
    return { status: 'unavailable', detail: 'Município sem código IBGE: SICONFI não pode ser consultado.' };
  }
  const ibgeCode = m.ibgeCode;
  const now = new Date();
  const year = now.getFullYear();
  const base = { municipalityId: m.id, ibgeCode };
  const dca = (y: number) => ({
    label: `contas anuais de ${y}`,
    run: () => collectSiconfiReport({ ...base, type: 'DCA' as const, year: y }).then((r) => r.entries),
  });
  const attempts = [
    {
      label: `relatório de ${year}`,
      run: () => collectLatestRreo({ ...base, year, fromPeriod: Math.ceil((now.getMonth() + 1) / 2) }).then((r) => r?.entries ?? 0),
    },
    dca(year - 1),
    // Contas anuais são entregues até abril: até lá, o último bimestre cobre o ano.
    { label: `relatório de ${year - 1}`, run: () => collectLatestRreo({ ...base, year: year - 1, fromPeriod: 6 }).then((r) => r?.entries ?? 0) },
    dca(year - 2),
    dca(year - 3),
    dca(year - 4),
    {
      label: `gestão fiscal de ${year - 1}`,
      run: () => collectSiconfiReport({ ...base, type: 'RGF', year: year - 1, period: 3, power: 'E' }).then((r) => r.entries),
    },
  ];
  const got: string[] = [];
  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      if ((await attempt.run()) > 0) got.push(attempt.label);
    } catch (err) {
      errors.push(`${attempt.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (got.length > 0) {
    return {
      status: 'done',
      detail: `Encontrado: ${got.join(', ')}.` + (errors.length ? ` Sem resposta da fonte: ${errors.join('; ')}.` : ''),
      result: { reports: got, errors },
    };
  }
  if (errors.length > 0) throw new Error(`SICONFI não respondeu: ${errors[0]}`);
  return {
    status: 'unavailable',
    detail: 'O município não tem relatórios publicados no SICONFI nos períodos consultados.',
  };
}

async function officialsStep(m: MunicipalityLite): Promise<StepOutcome> {
  if (m.state === 'DF') {
    return { status: 'unavailable', detail: 'O Distrito Federal não elege prefeito nem vereadores.' };
  }
  const where = { municipalityId: m.id, electionYear: TSE_ELECTION_YEAR };
  const fresh = await prisma.electedOfficial.findFirst({
    where: { ...where, collectedAt: { gte: new Date(Date.now() - OFFICIALS_MAX_AGE_MS) } },
    select: { id: true },
  });
  // O arquivo do TSE é por estado: um município atualiza todos os vizinhos.
  if (!fresh) await syncElectedOfficials(m.state);
  const count = await prisma.electedOfficial.count({ where });
  return count > 0
    ? { status: 'done', detail: `${count} eleitos em ${TSE_ELECTION_YEAR}, segundo o TSE.`, result: { officials: count } }
    : { status: 'unavailable', detail: `O TSE não lista eleitos deste município em ${TSE_ELECTION_YEAR}.` };
}

async function assetsStep(m: MunicipalityLite): Promise<StepOutcome> {
  const r = await syncAssetRecords(m.id);
  if (r.records === 0) {
    return { status: 'unavailable', detail: 'Nenhuma compra de veículo, máquina ou equipamento nas licitações e contratos coletados.' };
  }
  return {
    status: 'done',
    detail:
      `${r.records} registros sobre veículos, máquinas e equipamentos, ${r.acquisitions} de compra.` +
      (r.withoutItems > 0 ? ` ${r.withoutItems} compras sem detalhe dos itens na fonte.` : ''),
    result: { ...r },
  };
}

async function ibgePopulationStep(m: MunicipalityLite): Promise<StepOutcome> {
  if (!m.ibgeCode) {
    return { status: 'unavailable', detail: 'Município sem código IBGE: população não pode ser consultada.' };
  }
  const r = await collectIbgeMunicipality({ municipalityId: m.id, ibgeCode: m.ibgeCode });
  if (!r.population) {
    return { status: 'unavailable', detail: 'O IBGE não retornou estimativa de população para este município.' };
  }
  return {
    status: 'done',
    detail: `População: ${r.population.toLocaleString('pt-BR')} habitantes (${r.populationYear ?? 'ano não informado'}, IBGE).`,
    result: { population: r.population, populationYear: r.populationYear ?? null },
  };
}

async function healthChecksStep(): Promise<StepOutcome> {
  // Auto-cura: catálogo vazio (seed manual nunca rodou) semeia na hora.
  await ensureCatalogSeeded().catch(() => undefined);
  const entries = await prisma.apiCatalogEntry.findMany({
    where: { slug: { in: ['pncp-consulta', 'siconfi', 'ibge-localidades', 'ibge-agregados'] } },
    select: { id: true, slug: true, name: true },
  });
  if (entries.length === 0) {
    return {
      status: 'unavailable',
      detail: 'Fontes nacionais (PNCP, SICONFI, IBGE) ainda não estão no catálogo — nada para verificar.',
    };
  }
  const parts: string[] = [];
  for (const entry of entries) {
    const outcome = await runApiHealthCheck(entry.id);
    parts.push(
      outcome.skipped === 'circuit_open'
        ? `${entry.name}: verificação pausada (falhas recentes)`
        : `${entry.name}: ${outcome.ok ? 'no ar' : 'fora do ar/indisponível'}`
    );
  }
  return { status: 'done', detail: parts.join(' · ') + '.', result: { checked: entries.length } };
}

export const defaultMappingDeps: MappingDeps = {
  discovery: discoveryStep,
  collection: collectionStep,
  transparencyPortal: transparencyPortalStep,
  siconfi: siconfiStep,
  officials: officialsStep,
  assets: assetsStep,
  ibgePopulation: ibgePopulationStep,
  healthChecks: healthChecksStep,
  correlation: async (m) => {
    const r = await recalculateCorrelations(m.id);
    return {
      status: 'done',
      detail: `${r.links} vínculo(s) entre registros (${r.created} novo(s)).`,
      result: { links: r.links, created: r.created },
    };
  },
  coverage: async (m) => {
    const r = await recomputeCoverage(m.id);
    return {
      status: 'done',
      detail: `Cobertura comprovada: ${Math.round(r.coveragePercent)}% — ${r.statusLabel}.`,
      result: { status: r.status, coveragePercent: r.coveragePercent, pending: r.pending },
    };
  },
};

const STEP_RUNNERS: Record<MappingStepKey, (deps: MappingDeps, m: MunicipalityLite) => Promise<StepOutcome>> = {
  discovery: (d, m) => d.discovery(m),
  collection: (d, m) => d.collection(m),
  transparency_portal: (d, m) => d.transparencyPortal(m),
  siconfi: (d, m) => d.siconfi(m),
  officials: (d, m) => d.officials(m),
  assets: (d, m) => d.assets(m),
  ibge_population: (d, m) => d.ibgePopulation(m),
  health_checks: (d, m) => d.healthChecks(m),
  correlation: (d, m) => d.correlation(m),
  coverage: (d, m) => d.coverage(m),
};

function serializeRun(
  run: Record<string, unknown>,
  steps: Record<string, unknown>[],
  queuePosition: number | null = null
) {
  const doneCount = steps.filter((s) => ['done', 'failed', 'unavailable'].includes(String(s.status))).length;
  return {
    id: String(run.id),
    municipalityId: String(run.municipalityId),
    status: run.status,
    // Espera declarada: posição na fila quando pendente (1 = próximo).
    queuePosition: run.status === 'pending' ? queuePosition : null,
    maxConcurrent: Math.max(1, env.mapping.maxConcurrent),
    progressPercent: steps.length ? Math.round((doneCount / steps.length) * 100) : 0,
    startedAt: run.startedAt ?? null,
    finishedAt: run.finishedAt ?? null,
    createdAt: run.createdAt,
    steps: steps
      .slice()
      .sort((a, b) => Number(a.position) - Number(b.position))
      .map((s) => ({
        key: s.key,
        label: s.label,
        status: s.status,
        detail: s.detail ?? null,
        result: s.result ?? null,
        startedAt: s.startedAt ?? null,
        finishedAt: s.finishedAt ?? null,
      })),
  };
}

export async function getMappingRun(runId: string) {
  const run = await tdb.mappingRun.findUnique({ where: { id: runId } });
  if (!run) return null;
  const steps = await tdb.mappingStep.findMany({ where: { runId }, orderBy: { position: 'asc' } });
  let queuePosition: number | null = null;
  if (run.status === 'pending') {
    const pending = await tdb.mappingRun.findMany({
      where: { status: 'pending' },
      orderBy: { createdAt: 'asc' },
    });
    const idx = pending.findIndex((r: Record<string, unknown>) => String(r.id) === runId);
    queuePosition = idx >= 0 ? idx + 1 : null;
  }
  return serializeRun(run, steps, queuePosition);
}

export async function getLatestMappingRun(municipalityId: string) {
  const run = await tdb.mappingRun.findFirst({
    where: { municipalityId },
    orderBy: { createdAt: 'desc' },
  });
  if (!run) return null;
  return getMappingRun(String(run.id));
}

// Fila em processo com teto global de execuções simultâneas
// (MAPPING_MAX_CONCURRENT, padrão 2): o estado durável vive no banco,
// então restart não perde a execução — boot reenfileira pendentes.
// As etapas rápidas (gastos, população e eleitos) têm fila própria: sem isso,
// quem abre um município esperaria a coleta de contratos dos anteriores.
interface Lane { queue: string[]; running: Set<string>; steps: readonly MappingStepKey[] }
const QUICK_STEPS: readonly MappingStepKey[] = ['siconfi', 'ibge_population', 'officials'];
const quickLane: Lane = { queue: [], running: new Set(), steps: QUICK_STEPS };
const fullLane: Lane = { queue: [], running: new Set(), steps: MAPPING_STEPS.map((s) => s.key) };
let depsOverride: MappingDeps | null = null;

export function setMappingDepsForTests(deps: MappingDeps | null): void {
  depsOverride = deps;
}

function enqueue(runId: string): void {
  const known = [quickLane, fullLane].some((lane) => lane.running.has(runId) || lane.queue.includes(runId));
  if (known) return;
  quickLane.queue.push(runId);
  drain(quickLane);
}

function drain(lane: Lane): void {
  while (lane.running.size < Math.max(1, env.mapping.maxConcurrent) && lane.queue.length > 0) {
    const runId = lane.queue.shift();
    if (!runId) break;
    lane.running.add(runId);
    void executeMappingRun(runId, depsOverride ?? defaultMappingDeps, lane.steps)
      .catch((err) => console.error(`[MAPPING_ERROR] run=${runId}`, err))
      .finally(() => {
        lane.running.delete(runId);
        if (lane === quickLane) {
          fullLane.queue.push(runId);
          drain(fullLane);
        }
        drain(lane);
      });
  }
}

/**
 * Inicia (ou devolve a execução ativa) o mapeamento completo.
 * Clique repetido não duplica: idempotente por município. Município
 * mapeado há pouco devolve a execução recente com o cooldown declarado,
 * sem disparar coleta nova (visitante); operador pode furar.
 */
export async function startMapping(
  municipalityId: string,
  options: string | StartMappingOptions = {}
): Promise<{
  run: NonNullable<Awaited<ReturnType<typeof getMappingRun>>>;
  alreadyRunning: boolean;
  cooldown: MappingCooldown | null;
}> {
  const opts: StartMappingOptions =
    typeof options === 'string' ? { requestedById: options } : options;
  const municipality = await prisma.municipality.findUnique({ where: { id: municipalityId } });
  if (!municipality) throw new Error('Município não encontrado.');

  const active = await tdb.mappingRun.findFirst({
    where: { municipalityId, status: { in: ['pending', 'running'] } },
    orderBy: { createdAt: 'desc' },
  });
  if (active) {
    enqueue(String(active.id));
    const run = await getMappingRun(String(active.id));
    if (!run) throw new Error('Execução de mapeamento não encontrada.');
    return { run, alreadyRunning: true, cooldown: null };
  }

  const latest = await tdb.mappingRun.findFirst({
    where: { municipalityId, status: { in: ['completed', 'completed_with_warnings'] } },
    orderBy: { createdAt: 'desc' },
  });
  const cooldown = cooldownFor(
    latest?.finishedAt ? new Date(String(latest.finishedAt)) : null,
    opts
  );
  if (latest && cooldown) {
    const run = await getMappingRun(String(latest.id));
    if (!run) throw new Error('Execução de mapeamento não encontrada.');
    return { run, alreadyRunning: false, cooldown };
  }

  const created = await tdb.mappingRun.create({
    data: { municipalityId, status: 'pending', requestedById: opts.requestedById ?? null },
  });
  await tdb.mappingStep.createMany({
    data: MAPPING_STEPS.map((step, position) => ({
      runId: created.id, key: step.key, label: step.label, position, status: 'pending',
    })),
  });
  enqueue(String(created.id));
  const run = await getMappingRun(String(created.id));
  if (!run) throw new Error('Execução de mapeamento não encontrada.');
  return { run, alreadyRunning: false, cooldown: null };
}

/**
 * Retoma uma execução: só etapas falhadas/indisponíveis rodam de novo.
 * Público como o disparo, com o mesmo cooldown por município — retomar
 * em loop não vira coleta infinita. Sem etapa pendente, é no-op honesto.
 */
export async function retryMapping(
  runId: string,
  opts: StartMappingOptions = {}
): Promise<{
  run: NonNullable<Awaited<ReturnType<typeof getMappingRun>>>;
  cooldown: MappingCooldown | null;
} | null> {
  const run = await tdb.mappingRun.findUnique({ where: { id: runId } });
  if (!run) return null;
  if (run.status === 'pending' || run.status === 'running') {
    enqueue(runId);
    const current = await getMappingRun(runId);
    return current ? { run: current, cooldown: null } : null;
  }
  const steps = await tdb.mappingStep.findMany({ where: { runId } });
  const retryable = steps.some((s) => s.status === 'failed' || s.status === 'unavailable');
  if (!retryable) {
    const current = await getMappingRun(runId);
    return current ? { run: current, cooldown: null } : null;
  }
  const cooldown = cooldownFor(
    run.finishedAt ? new Date(String(run.finishedAt)) : null,
    opts
  );
  if (cooldown) {
    const current = await getMappingRun(runId);
    return current ? { run: current, cooldown } : null;
  }
  await tdb.mappingStep.updateMany({
    where: { runId, status: { in: ['failed', 'unavailable'] } },
    data: { status: 'pending', detail: null, startedAt: null, finishedAt: null },
  });
  await tdb.mappingRun.update({
    where: { id: runId },
    data: { status: 'pending', finishedAt: null },
  });
  enqueue(runId);
  const current = await getMappingRun(runId);
  return current ? { run: current, cooldown: null } : null;
}

/**
 * Executa as etapas pendentes em ordem, persistindo cada transição. Com um
 * recorte de etapas, a execução volta a "pendente" até o restante rodar.
 */
export async function executeMappingRun(
  runId: string,
  deps: MappingDeps,
  only: readonly MappingStepKey[] = MAPPING_STEPS.map((s) => s.key)
): Promise<void> {
  const run = await tdb.mappingRun.findUnique({ where: { id: runId } });
  if (!run) return;
  const municipality = await prisma.municipality.findUnique({
    where: { id: String(run.municipalityId) },
    select: { id: true, city: true, state: true, ibgeCode: true, cnpj: true },
  });
  if (!municipality) {
    await tdb.mappingRun.update({
      where: { id: runId },
      data: { status: 'failed', finishedAt: new Date() },
    });
    return;
  }

  await tdb.mappingRun.update({
    where: { id: runId },
    data: { status: 'running', startedAt: run.startedAt ?? new Date(), finishedAt: null },
  });

  const steps = await tdb.mappingStep.findMany({
    where: { runId },
    orderBy: { position: 'asc' },
  });

  for (const step of steps) {
    const key = String(step.key) as MappingStepKey;
    // Quem já terminou, bem ou mal, só roda de novo se "retomar" devolver a pendente.
    if (step.status !== 'pending' || !only.includes(key)) continue;
    const runner = STEP_RUNNERS[key];
    await tdb.mappingStep.update({
      where: { id: step.id },
      data: { status: 'running', startedAt: new Date(), finishedAt: null, detail: null },
    });
    try {
      const outcome = runner
        ? await runner(deps, municipality)
        : { status: 'unavailable' as const, detail: 'Etapa desconhecida nesta versão.' };
      await tdb.mappingStep.update({
        where: { id: step.id },
        data: {
          status: outcome.status,
          detail: outcome.detail,
          result: outcome.result ?? null,
          finishedAt: new Date(),
        },
      });
    } catch (err) {
      await tdb.mappingStep.update({
        where: { id: step.id },
        data: {
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          finishedAt: new Date(),
        },
      });
    }
  }

  const finalSteps = await tdb.mappingStep.findMany({ where: { runId } });
  if (finalSteps.some((s) => s.status === 'pending')) {
    await tdb.mappingRun.update({ where: { id: runId }, data: { status: 'pending' } });
    return;
  }
  const anyFailed = finalSteps.some((s) => s.status === 'failed');
  const anyUnavailable = finalSteps.some((s) => s.status === 'unavailable');
  const allDone = finalSteps.every((s) => s.status === 'done');
  await tdb.mappingRun.update({
    where: { id: runId },
    data: {
      status: allDone ? 'completed' : 'completed_with_warnings',
      finishedAt: new Date(),
    },
  });
  void anyFailed;
  void anyUnavailable;
}

const REFRESH_AFTER_DAYS = 7;
const REFRESH_BATCH = 10;

/** Atualiza aos poucos os municípios já consultados, do mais antigo ao mais novo. */
export async function refreshStaleMappings(now = new Date()): Promise<number> {
  const latest = await prisma.mappingRun.groupBy({
    by: ['municipalityId'],
    _max: { createdAt: true },
    orderBy: { _max: { createdAt: 'asc' } },
    having: { createdAt: { _max: { lt: new Date(now.getTime() - REFRESH_AFTER_DAYS * 86_400_000) } } },
    take: REFRESH_BATCH,
  });
  for (const { municipalityId } of latest) await startMapping(municipalityId, { bypassCooldown: true });
  return latest.length;
}

export async function ensureRefreshSchedule(): Promise<void> {
  const existing = await prisma.collectionSchedule.findFirst({ where: { kind: 'mapping_refresh' } });
  if (existing) return;
  await prisma.collectionSchedule.create({
    data: { kind: 'mapping_refresh', intervalMinutes: 360, enabled: true, nextRunAt: new Date(Date.now() + 360 * 60_000) },
  });
}

/** Boot: reenfileira execuções pendentes ou interrompidas por restart. */
export async function resumePendingMappings(): Promise<number> {
  const runs = await tdb.mappingRun.findMany({
    where: { status: { in: ['pending', 'running'] } },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });
  for (const run of runs) {
    // Etapa marcada running num processo que morreu volta a pendente.
    await tdb.mappingStep.updateMany({
      where: { runId: run.id, status: 'running' },
      data: { status: 'pending', startedAt: null },
    });
    enqueue(String(run.id));
  }
  return runs.length;
}
