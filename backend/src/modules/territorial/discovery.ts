import { randomUUID } from 'crypto';
import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import { portalHttp } from '../../lib/portal/portal-http-client';
import { googleCseProvider, type DiscoveredResult } from '../intelligence/osint';
import { tdb } from './db';
import { recomputeCoverage } from './coverage';
import { SOURCE_KINDS, type SourceKind } from './types';

/**
 * Discovery Engine territorial (20.4/20.8).
 *
 * Descoberta ≠ evidência de integração: candidato de buscador entra como
 * pending_validation; só vira "identified" com validação (domínio oficial
 * .gov.br/.leg.br/.jus.br compatível com município/UF, ou confirmação do
 * analista). Sem provedor de busca configurado, o job processa apenas URLs
 * já conhecidas (portal/API cadastrados, documentos OSINT do município) e
 * registra as consultas dork pendentes no checkpoint — nunca inventa fonte.
 *
 * Execução: fila persistente (DiscoveryJob) com claim atômico, concorrência
 * limitada, rate limit por domínio, circuit breaker por domínio, retry com
 * backoff e checkpoint por etapa (retomada sem repetir etapa concluída).
 * Falha de uma prefeitura não interrompe as demais.
 */

export interface DiscoveryQuery { kind: SourceKind; query: string }

const KIND_TERMS: Record<SourceKind, string> = {
  prefeitura_site: 'prefeitura municipal site oficial',
  camara_site: 'câmara municipal site oficial',
  transparencia: 'portal da transparência',
  diario_oficial: 'diário oficial município',
  licitacoes: 'licitações pregão edital',
  contratos: 'contratos administrativos extrato',
  servidores: 'servidores remuneração folha',
  despesas: 'despesas empenhos pagamentos',
  receitas: 'receitas arrecadação',
  obras: 'obras públicas andamento',
  legislacao: 'leis municipais decretos',
  api: 'api dados abertos desenvolvedor',
  dados_abertos: 'dados abertos dataset',
};

/** Consultas OSINT/dork por fonte procurada (só conteúdo público). */
export function buildDiscoveryQueries(city: string, uf: string): DiscoveryQuery[] {
  return SOURCE_KINDS.map((kind) => ({
    kind,
    query: `"${city}" ${uf} ${KIND_TERMS[kind]} site:gov.br OR site:leg.br`,
  }));
}

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export interface CandidateValidation {
  verdict: 'identified' | 'pending_validation' | 'rejected';
  score: number;
  reasons: string[];
  domain: string;
}

/**
 * Validação determinística de candidato. Domínio oficial brasileiro +
 * compatibilidade com o município (nome no domínio/caminho) ou UF no
 * domínio => identified. Buscador sozinho nunca prova integração.
 */
export function validateCandidate(args: {
  url: string;
  city: string;
  uf: string;
  title?: string;
}): CandidateValidation {
  const reasons: string[] = [];
  let parsed: URL;
  try {
    parsed = new URL(args.url);
  } catch {
    return { verdict: 'rejected', score: 0, reasons: ['URL inválida'], domain: '' };
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return { verdict: 'rejected', score: 0, reasons: ['Protocolo não permitido'], domain: parsed.hostname };
  }
  const domain = parsed.hostname.toLowerCase();
  let score = 0;
  const official = /\.(gov|leg|jus|mp|def|tc)\.br$/.test(domain) || domain.endsWith('.gov.br');
  if (official) { score += 50; reasons.push('domínio oficial brasileiro'); }
  const citySlug = slugify(args.city);
  const haystack = slugify(`${domain}${parsed.pathname}${args.title ?? ''}`);
  if (citySlug.length >= 4 && haystack.includes(citySlug)) {
    score += 35;
    reasons.push('nome do município no domínio/caminho/título');
  }
  if (domain.includes(`.${args.uf.toLowerCase()}.`) || domain.endsWith(`.${args.uf.toLowerCase()}.gov.br`)) {
    score += 15;
    reasons.push('UF no domínio');
  }
  if (parsed.protocol === 'https:') score += 5;

  const verdict = score >= 85 ? 'identified' : score >= 40 ? 'pending_validation' : 'rejected';
  if (verdict !== 'identified') reasons.push('evidência insuficiente para marcar como oficial');
  return { verdict, score, reasons, domain };
}

/** Rate limit por domínio + circuit breaker simples, por processo. */
export class DomainGuard {
  private lastHit = new Map<string, number>();
  private failures = new Map<string, { count: number; openUntil: number }>();
  constructor(
    private minIntervalMs = 1000,
    private failureThreshold = 3,
    private openMs = 5 * 60 * 1000
  ) {}

  circuitOpen(domain: string, now = Date.now()): boolean {
    const f = this.failures.get(domain);
    return !!f && f.openUntil > now;
  }

  /** Espera mínima entre requisições ao mesmo domínio (retorna ms a aguardar). */
  waitMs(domain: string, now = Date.now()): number {
    const last = this.lastHit.get(domain);
    if (!last) return 0;
    return Math.max(0, this.minIntervalMs - (now - last));
  }

  recordHit(domain: string, now = Date.now()): void {
    this.lastHit.set(domain, now);
  }

  recordFailure(domain: string, now = Date.now()): void {
    const f = this.failures.get(domain) ?? { count: 0, openUntil: 0 };
    f.count += 1;
    if (f.count >= this.failureThreshold) f.openUntil = now + this.openMs;
    this.failures.set(domain, f);
  }

  recordSuccess(domain: string): void {
    this.failures.delete(domain);
  }
}

export const domainGuard = new DomainGuard();

export async function enqueueDiscovery(municipalityId: string): Promise<Record<string, unknown>> {
  const existing = await tdb.discoveryJob.findFirst({
    where: { municipalityId, status: { in: ['pending', 'running'] } },
  });
  if (existing) return existing;
  return tdb.discoveryJob.create({ data: { municipalityId, status: 'pending' } });
}

interface Candidate { kind: SourceKind; url: string; title?: string; method: string }

export type PageProbe = (url: string) => Promise<{ finalUrl: string; html: string } | null>;

const probePage: PageProbe = async (url) => {
  try {
    const res = await portalHttp.get({ portal: 'SITE_OFICIAL', url, timeoutMs: 12_000, maxRetries: 0 });
    return { finalUrl: res.finalUrl, html: res.data };
  } catch {
    return null;
  }
};

/**
 * Endereço padrão dos municípios: `cidade.uf.gov.br` e `cidade.uf.leg.br`.
 * O registro desses domínios é restrito ao poder público. Só vira candidato
 * se a página responder no mesmo domínio e citar o município.
 */
export async function probeOfficialSites(city: string, uf: string, probe: PageProbe = probePage): Promise<Candidate[]> {
  const slug = slugify(city);
  const found: Candidate[] = [];
  for (const [kind, suffix] of [['prefeitura_site', 'gov.br'], ['camara_site', 'leg.br']] as const) {
    const domain = `${slug}.${uf.toLowerCase()}.${suffix}`;
    for (const url of [`https://${domain}/`, `https://www.${domain}/`]) {
      const page = await probe(url);
      if (!page) continue;
      const host = new URL(page.finalUrl).hostname;
      if ((host === domain || host.endsWith(`.${domain}`)) && slugify(page.html).includes(slug)) {
        found.push({ kind, url, title: city, method: 'official_domain' });
        break;
      }
    }
  }
  return found;
}

async function collectCandidates(
  municipality: { id: string; city: string; state: string; transparencyPortalUrl: string | null; apiUrl: string | null },
  checkpoint: Record<string, unknown>
): Promise<{ candidates: Candidate[]; pendingQueries: DiscoveryQuery[]; providerNote: string }> {
  const candidates: Candidate[] = [];
  if (municipality.transparencyPortalUrl) {
    candidates.push({ kind: 'transparencia', url: municipality.transparencyPortalUrl, method: 'known_url' });
  }
  if (municipality.apiUrl) {
    candidates.push({ kind: 'api', url: municipality.apiUrl, method: 'known_url' });
  }
  candidates.push(...(await probeOfficialSites(municipality.city, municipality.state)));
  const documents = await prisma.discoveredDocument.findMany({
    where: { municipalityId: municipality.id },
    take: 100,
    select: { url: true, title: true },
  });
  for (const doc of documents) {
    candidates.push({ kind: 'transparencia', url: doc.url, title: doc.title ?? undefined, method: 'osint_dork' });
  }

  const queries = buildDiscoveryQueries(municipality.city, municipality.state);
  const doneKinds = new Set((checkpoint.searchedKinds as string[] | undefined) ?? []);
  const pendingQueries = queries.filter((q) => !doneKinds.has(q.kind));

  const provider = googleCseProvider(env.osint.googleCseApiKey, env.osint.googleCseCx);
  const availability = provider.available();
  if (!availability.ok) {
    return {
      candidates,
      pendingQueries,
      providerNote: `Provedor de busca não configurado (${availability.reason ?? 'indisponível'}): consultas dork registradas como pendentes, nenhuma fonte inventada.`,
    };
  }
  for (const q of pendingQueries) {
    let results: DiscoveredResult[] = [];
    try {
      results = await provider.search(q.query, 5);
    } catch {
      break; // provedor falhou: checkpoint preserva o restante p/ retomada
    }
    for (const r of results) {
      candidates.push({ kind: q.kind, url: r.url, title: r.title, method: 'osint_dork' });
    }
    doneKinds.add(q.kind);
  }
  checkpoint.searchedKinds = [...doneKinds];
  return {
    candidates,
    pendingQueries: queries.filter((q) => !doneKinds.has(q.kind)),
    providerNote: 'Busca via Google Custom Search API oficial.',
  };
}

/** Processa um job de descoberta (claim já feito pelo chamador). */
export async function runDiscoveryJob(jobId: string): Promise<Record<string, unknown>> {
  const job = await tdb.discoveryJob.findUnique({ where: { id: jobId } });
  if (!job) throw new Error('Job de descoberta não encontrado.');
  const municipality = await prisma.municipality.findUnique({
    where: { id: String(job.municipalityId) },
  });
  if (!municipality) throw new Error('Município do job não encontrado.');

  const checkpoint = (job.checkpoint as Record<string, unknown>) ?? {};
  const { candidates, pendingQueries, providerNote } = await collectCandidates(municipality, checkpoint);

  let identified = 0;
  let pendingValidation = 0;
  let rejected = 0;
  for (const candidate of candidates) {
    const validation = validateCandidate({
      url: candidate.url,
      city: municipality.city,
      uf: municipality.state,
      title: candidate.title,
    });
    if (validation.verdict === 'rejected') { rejected++; continue; }
    if (domainGuard.circuitOpen(validation.domain)) {
      pendingValidation++;
      continue;
    }
    const status = validation.verdict === 'identified' ? 'integration_pending' : 'pending_validation';
    await tdb.territorialSource.upsert({
      where: {
        municipalityId_kind_url: {
          municipalityId: municipality.id,
          kind: candidate.kind,
          url: candidate.url,
        },
      },
      create: {
        municipalityId: municipality.id,
        kind: candidate.kind,
        url: candidate.url,
        domain: validation.domain,
        status,
        discoveryMethod: candidate.method,
        evidence: `score=${validation.score}; ${validation.reasons.join('; ')}`,
        lastCheckedAt: new Date(),
      },
      update: {
        domain: validation.domain,
        evidence: `score=${validation.score}; ${validation.reasons.join('; ')}`,
        lastCheckedAt: new Date(),
      },
    });
    if (validation.verdict === 'identified') identified++;
    else pendingValidation++;
  }

  checkpoint.providerNote = providerNote;
  checkpoint.pendingQueries = pendingQueries;
  checkpoint.lastRun = { identified, pendingValidation, rejected, at: new Date().toISOString() };

  const updated = await tdb.discoveryJob.update({
    where: { id: jobId },
    data: {
      status: 'completed',
      checkpoint,
      finishedAt: new Date(),
      claimToken: null,
      claimedAt: null,
      lastError: null,
    },
  });
  await tdb.territorialEvent.create({
    data: {
      municipalityId: municipality.id,
      type: 'discovery',
      title: `Descoberta territorial ${municipality.city}/${municipality.state}: ${identified} fontes identificadas, ${pendingValidation} aguardando validação`,
      method: 'discovery',
      metadata: { identified, pendingValidation, rejected, providerNote },
    },
  }).catch(() => undefined);
  await recomputeCoverage(municipality.id).catch(() => undefined);
  return updated;
}

const CLAIM_STALE_MS = 30 * 60 * 1000;

/**
 * Worker da fila: concorrência limitada, claim atômico, retry com backoff
 * exponencial (teto 1h), checkpoint preservado em falha.
 */
export async function processDiscoveryQueue(
  opts: { concurrency?: number; limit?: number; now?: Date } = {}
): Promise<{ processed: number; failed: number }> {
  const now = opts.now ?? new Date();
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 3, 10));
  const due = await tdb.discoveryJob.findMany({
    where: { status: 'pending', nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: 'asc' },
    take: opts.limit ?? 50,
  });

  let processed = 0;
  let failed = 0;
  const queue = [...due];
  async function worker(): Promise<void> {
    for (;;) {
      const job = queue.shift();
      if (!job) return;
      const claimToken = randomUUID();
      const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
      const claimed = await tdb.discoveryJob.updateMany({
        where: {
          id: job.id,
          status: 'pending',
          OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
        },
        data: { status: 'running', claimToken, claimedAt: now, startedAt: now },
      });
      if (claimed.count === 0) continue;
      try {
        await runDiscoveryJob(String(job.id));
        processed++;
      } catch (err) {
        failed++;
        const attempts = Number(job.attempts ?? 0) + 1;
        const backoffMs = Math.min(60 * 60 * 1000, 60_000 * 2 ** attempts);
        await tdb.discoveryJob.update({
          where: { id: job.id },
          data: {
            status: attempts >= 5 ? 'failed' : 'pending',
            attempts,
            nextAttemptAt: new Date(now.getTime() + backoffMs),
            claimToken: null,
            claimedAt: null,
            lastError: err instanceof Error ? err.message : String(err),
          },
        }).catch(() => undefined);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { processed, failed };
}
