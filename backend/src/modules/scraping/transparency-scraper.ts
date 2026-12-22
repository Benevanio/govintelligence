import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';
import { prisma } from '../../database/prisma';
import {
  fetchDiscoveredDocument,
  documentUrlHash,
  normalizeDocumentUrl,
} from '../intelligence/osint';

/**
 * Scraper público do Portal da Transparência e demais fontes sem API
 * (diário oficial, câmara, TCE/estadual quando identificados).
 *
 * Regras inegociáveis: só URL pública de domínio oficial já identificado
 * (cadastro do município, fonte territorial ou instituição evidenciada —
 * padrão de URL só é tentado a partir de domínio oficial conhecido);
 * robots.txt respeitado (bloqueio vira status declarado, nunca contorno);
 * anti-SSRF em cada redirect via fetchDiscoveredDocument; sem login,
 * sem captcha bypass; rate limit por domínio; proveniência em cada
 * registro; dedup por hash. Onde não houver estrutura, o documento é
 * indexado com o texto extraído — nada é inventado.
 */

export type SourceSection =
  | 'licitacoes' | 'contratos' | 'despesas' | 'receitas' | 'folha'
  | 'diarias' | 'convenios' | 'diario_oficial' | 'camara' | 'transparencia' | 'outro';

export const SECTION_LABELS: Record<SourceSection, string> = {
  licitacoes: 'Licitações',
  contratos: 'Contratos',
  despesas: 'Despesas/empenhos/pagamentos',
  receitas: 'Receitas',
  folha: 'Folha/servidores',
  diarias: 'Diárias',
  convenios: 'Convênios',
  diario_oficial: 'Diário oficial',
  camara: 'Câmara municipal',
  transparencia: 'Portal da Transparência',
  outro: 'Fonte pública',
};

const SECTION_PATTERNS: [SourceSection, RegExp][] = [
  ['licitacoes', /licita|pregao|pregão|dispensa|inexigibilidade|edital/i],
  ['contratos', /contrato/i],
  ['folha', /folha|servidor|remuneracao|remuneração|quadro-de-pessoal/i],
  ['despesas', /despesa|empenho|pagamento|liquidacao|liquidação/i],
  ['receitas', /receita|arrecadacao|arrecadação/i],
  ['diarias', /diaria|diária|passagem/i],
  ['convenios', /convenio|convênio|transferencia|transferência/i],
  ['diario_oficial', /diario|diário|publicacao-oficial|publicação-oficial/i],
  ['camara', /camara|câmara|vereador|legislativo/i],
  ['transparencia', /transparencia|transparência|e-sic|esic|acesso-a-informacao/i],
];

export function classifySection(text: string): SourceSection {
  for (const [section, pattern] of SECTION_PATTERNS) {
    if (pattern.test(text)) return section;
  }
  return 'outro';
}

export interface ScrapedRow { cells: string[]; link?: string }

/** Linhas de tabela HTML (parser genérico dos portais municipais comuns). */
export function extractTableRows(html: string): ScrapedRow[] {
  const $ = cheerio.load(html);
  const rows: ScrapedRow[] = [];
  $('table tbody tr, table tr').each((_, el) => {
    const cells = $(el).find('td').map((__, td) => $(td).text().replace(/\s+/g, ' ').trim()).get();
    if (cells.length < 2 || cells.every((c) => !c)) return;
    const href = $(el).find('a[href]').first().attr('href');
    rows.push({ cells, link: href });
  });
  return rows;
}

/** Links de seção pública a partir da página inicial do portal. */
export function extractSectionLinks(html: string, baseUrl: string): { url: string; section: SourceSection }[] {
  const $ = cheerio.load(html);
  const seen = new Set<string>();
  const out: { url: string; section: SourceSection }[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) return;
    let url: URL;
    try { url = new URL(href, baseUrl); } catch { return; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    const section = classifySection(`${url.pathname} ${$(el).text()}`);
    if (section === 'outro') return;
    const key = url.toString();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ url: key, section });
  });
  return out.slice(0, 24);
}

/**
 * URLs candidatas do portal a partir de domínio oficial conhecido:
 * padrões comuns (/portal, /transparencia, transparencia.<dominio>).
 * Sem domínio oficial evidenciado, retorna vazio — nunca chuta domínio.
 */
export function candidatePortalUrls(knownUrls: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const raw of knownUrls) {
    if (!raw) continue;
    let url: URL;
    try { url = new URL(raw); } catch { continue; }
    out.add(url.toString());
    const host = url.hostname;
    if (!/\.gov\.br$|\.leg\.br$|\.jus\.br$|\.tc\.br$/.test(host)) continue;
    out.add(`${url.origin}/portal`);
    out.add(`${url.origin}/transparencia`);
    if (!host.startsWith('transparencia.') && !host.startsWith('www.')) {
      out.add(`https://transparencia.${host}/`);
    }
  }
  return [...out];
}

export interface SourceOutcome {
  label: string;
  url: string;
  section: SourceSection;
  status: 'collected' | 'robots_blocked' | 'unavailable' | 'indexed';
  records: number;
  detail: string;
}

export interface ScrapeResult {
  outcomes: SourceOutcome[];
  totalRecords: number;
  detail: string;
}

const USER_AGENT = 'GovIntelligence/1.0 (+https://github.com/Benevanio/govintelligence; coleta publica com robots.txt)';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ScrapeDeps {
  fetchFn?: typeof fetch;
  resolver?: (hostname: string) => Promise<string[]>;
  delayMs?: number;
  maxPages?: number;
}

async function storeDocument(
  municipalityId: string, url: string, section: SourceSection,
  fetched: { contentHash: string; contentType: string; bytes: Buffer; extractedText: string | null; finalUrl: string },
  records: number
): Promise<void> {
  const normalized = normalizeDocumentUrl(fetched.finalUrl);
  const doc = await prisma.discoveredDocument.upsert({
    where: { urlHash: documentUrlHash(normalized) },
    update: {
      municipalityId, validationStatus: 'validated', contentHash: fetched.contentHash,
      lastFetchedAt: new Date(),
      metadata: { section, records, provider: 'scraper_publico', collectedAt: new Date().toISOString() },
    },
    create: {
      municipalityId, url: normalized, urlHash: documentUrlHash(normalized),
      provider: 'scraper_publico', validationStatus: 'validated',
      contentHash: fetched.contentHash, lastFetchedAt: new Date(),
      metadata: { section, records, provider: 'scraper_publico', collectedAt: new Date().toISOString() },
    },
  });
  const existing = await prisma.documentVersion.findFirst({
    where: { documentId: doc.id, contentHash: fetched.contentHash },
  });
  if (!existing) {
    const count = await prisma.documentVersion.count({ where: { documentId: doc.id } });
    await prisma.documentVersion.create({
      data: {
        documentId: doc.id, version: count + 1, contentHash: fetched.contentHash,
        contentType: fetched.contentType, byteSize: fetched.bytes.length,
        extractedText: fetched.extractedText, sourceUrl: fetched.finalUrl,
      },
    });
  }
}

async function upsertProcurements(
  municipalityId: string, rows: ScrapedRow[], sourceUrl: string
): Promise<number> {
  let saved = 0;
  for (const row of rows.slice(0, 200)) {
    const [processNumber, object] = [row.cells[0], row.cells.find((c) => c.length > 15) ?? row.cells[1]];
    // Tabela qualquer não é licitação: exige número/ano do processo.
    if (!object || !/\d+\s*[/-]\s*(19|20)\d{2}\b/.test(processNumber ?? '')) continue;
    // Sem o status: mudança de situação atualiza o registro, não cria outro.
    const externalId = `SCRAPER-${createHash('sha256').update(`${new URL(sourceUrl).hostname}|${processNumber}|${object}`).digest('hex').slice(0, 24)}`;
    const known = await prisma.procurement.findFirst({
      where: { municipalityId, collectionMethod: 'scraper_portal_transparencia', processNumber, object },
      select: { externalId: true },
    });
    await prisma.procurement.upsert({
      where: { municipalityId_externalId: { municipalityId, externalId: known?.externalId ?? externalId } },
      update: { object, status: row.cells[row.cells.length - 1] || undefined, collectedAt: new Date() },
      create: {
        municipalityId, externalId, processNumber, object,
        status: row.cells[row.cells.length - 1] || null,
        sourceUrl, collectionMethod: 'scraper_portal_transparencia',
        rawData: { cells: row.cells, link: row.link ?? null },
        collectedAt: new Date(),
      },
    });
    saved++;
  }
  return saved;
}

/**
 * Coleta pública das fontes do município: portal da transparência e
 * demais fontes identificadas sem API. Resultado honesto por fonte.
 */
export async function scrapeMunicipalitySources(
  municipalityId: string, deps: ScrapeDeps = {}
): Promise<ScrapeResult> {
  const municipality = await prisma.municipality.findUnique({
    where: { id: municipalityId },
    select: { id: true, city: true, state: true, transparencyPortalUrl: true, apiUrl: true },
  });
  if (!municipality) throw new Error('Município não encontrado para coleta do portal.');

  const [sources, institutions] = await Promise.all([
    prisma.territorialSource.findMany({ where: { municipalityId }, select: { id: true, kind: true, url: true } }),
    prisma.municipalInstitution.findMany({
      where: { municipalityId, officialUrl: { not: null } },
      select: { kind: true, officialUrl: true },
    }),
  ]);

  const known = [
    municipality.transparencyPortalUrl, municipality.apiUrl,
    ...sources.map((s) => s.url), ...institutions.map((i) => i.officialUrl),
  ];
  const candidates = candidatePortalUrls(known);
  if (candidates.length === 0) {
    return {
      outcomes: [], totalRecords: 0,
      detail: 'Portal da Transparência não identificado ainda — nenhum domínio oficial evidenciado; nada foi inventado. A descoberta de fontes procura o portal oficial.',
    };
  }

  const delayMs = deps.delayMs ?? 1200;
  const maxPages = deps.maxPages ?? 14;
  const outcomes: SourceOutcome[] = [];
  const queue: { url: string; section: SourceSection }[] =
    candidates.slice(0, 4).map((url) => ({ url, section: classifySection(url) === 'outro' ? 'transparencia' : classifySection(url) }));
  const visited = new Set<string>();
  let pages = 0;

  while (queue.length > 0 && pages < maxPages) {
    const { url, section } = queue.shift()!;
    if (visited.has(url)) continue;
    visited.add(url);
    pages++;
    const label = SECTION_LABELS[section];
    try {
      const fetched = await fetchDiscoveredDocument(url, {
        userAgent: USER_AGENT, fetchFn: deps.fetchFn, resolver: deps.resolver,
      });
      const html = fetched.contentType.includes('text/html') ? fetched.bytes.toString('utf8') : '';
      const rows = html ? extractTableRows(html) : [];
      let records = rows.length;
      if (section === 'licitacoes' && rows.length > 0) {
        records = await upsertProcurements(municipalityId, rows, fetched.finalUrl);
      }
      await storeDocument(municipalityId, url, section, fetched, records);
      outcomes.push({
        label, url: fetched.finalUrl, section,
        status: records > 0 ? 'collected' : 'indexed', records,
        detail: records > 0
          ? `${label}: ${records} registro(s) coletado(s) do portal público.`
          : `${label}: página pública indexada (sem tabela estruturada nesta página).`,
      });
      if (html && pages < maxPages) {
        for (const link of extractSectionLinks(html, fetched.finalUrl)) {
          if (!visited.has(link.url)) queue.push(link);
        }
      }
    } catch (err) {
      const code = (err as { code?: string }).code;
      const message = err instanceof Error ? err.message : String(err);
      outcomes.push({
        label, url, section,
        status: code === 'ROBOTS_BLOCKED' || code === 'ROBOTS_UNAVAILABLE' ? 'robots_blocked' : 'unavailable',
        records: 0,
        detail: code?.startsWith('ROBOTS')
          ? `${label}: bloqueado pelo robots.txt do portal (${message}). Não contornamos — use importação do arquivo público ou o PNCP.`
          : `${label}: indisponível (${message}).`,
      });
    }
    if (queue.length > 0 && delayMs > 0) await sleep(delayMs);
  }

  // Reflete o resultado nas fontes territoriais identificadas.
  for (const outcome of outcomes) {
    await prisma.territorialSource.updateMany({
      where: { municipalityId, url: outcome.url },
      data: outcome.status === 'collected' || outcome.status === 'indexed'
        ? { status: 'integrated', lastCollectedAt: new Date(), lastCheckedAt: new Date(), lastError: null }
        : { status: 'unavailable', lastCheckedAt: new Date(), lastError: outcome.detail },
    }).catch(() => undefined);
  }

  const totalRecords = outcomes.reduce((acc, o) => acc + o.records, 0);
  const collected = outcomes.filter((o) => o.status === 'collected');
  return {
    outcomes, totalRecords,
    detail: collected.length > 0
      ? outcomes.map((o) => o.detail).join(' ')
      : `Nenhum registro estruturado coletado do portal nesta rodada. ${outcomes.map((o) => o.detail).join(' ')}`,
  };
}
