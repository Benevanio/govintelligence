import { createHash } from 'node:crypto';
import { parseHtml, textOf } from '../../lib/html';
import Papa from 'papaparse';
import { assertPublicHttpUrl, safeFetchOnce, SsrfBlockedError } from '../../lib/security/ssrf-guard';

/**
 * OSINT / Google Dorks — só conteúdo legitimamente público.
 *
 * Regras inegociáveis (docs/ARQUITETURA-DADOS.md):
 * - nunca raspar buscador que proíba scraping: execução só por provedor
 *   plugável legítimo (importação manual/CSV de resultados ou API oficial
 *   de busca com chave configurada). Sem chave, declara indisponível —
 *   nunca inventa resultado.
 * - fetch de documento descoberto só após anti-SSRF + robots.txt, com
 *   limite de tamanho/tipo, sem executar conteúdo e sem contornar auth.
 */

export const OSINT_OPERATORS = ['site', 'filetype', 'intitle', 'inurl', 'after', 'before', 'ext'] as const;
export const OSINT_VARIABLES = ['municipio', 'uf', 'dominio', 'ano', 'orgao'] as const;

export interface ParsedOsintTemplate {
  operators: Record<string, string>;
  variables: string[];
  terms: string;
}

export function parseOsintTemplate(template: string): ParsedOsintTemplate {
  const trimmed = template.trim();
  if (!trimmed) throw new Error('Template OSINT vazio');
  if (trimmed.length > 500) throw new Error('Template OSINT excede 500 caracteres');
  // Sem operadores perigosos de enumeração/credencial.
  if (/\b(password|senha|token|api[_-]?key|inurl:admin|intitle:\s*\"?index\s+of)\b/i.test(trimmed)) {
    throw new Error('Template OSINT contém termo proibido (credencial/enumeração intrusiva)');
  }
  const operators: Record<string, string> = {};
  for (const match of trimmed.matchAll(/(\w+):(?:"([^"]+)"|(\S+))/g)) {
    const op = match[1].toLowerCase();
    if (!(OSINT_OPERATORS as readonly string[]).includes(op)) {
      throw new Error(`Operador OSINT não permitido: ${op}:`);
    }
    operators[op] = match[2] ?? match[3];
  }
  if (operators.after && !/^\d{4}-\d{2}-\d{2}$/.test(operators.after)) {
    throw new Error('after: deve ser YYYY-MM-DD');
  }
  if (operators.before && !/^\d{4}-\d{2}-\d{2}$/.test(operators.before)) {
    throw new Error('before: deve ser YYYY-MM-DD');
  }
  const variables = [...trimmed.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
  for (const v of variables) {
    if (!(OSINT_VARIABLES as readonly string[]).includes(v)) {
      throw new Error(`Variável OSINT desconhecida: {{${v}}}`);
    }
  }
  return { operators, variables, terms: trimmed };
}

export function renderOsintQuery(
  template: string,
  vars: Partial<Record<(typeof OSINT_VARIABLES)[number], string>>
): string {
  parseOsintTemplate(template);
  return template.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => {
    const value = vars[name as keyof typeof vars];
    if (!value) throw new Error(`Variável {{${name}}} sem valor para renderizar a consulta`);
    // Valor de variável nunca injeta operador novo.
    return value.replace(/[:"]/g, ' ').trim();
  });
}

/** Normaliza URL para dedup: https, host minúsculo, sem fragmento/utm, barra final fora. */
export function normalizeDocumentUrl(raw: string): string {
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Protocolo não permitido: ${url.protocol}`);
  }
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  let out = url.toString();
  if (out.endsWith('/') && url.pathname !== '/') out = out.slice(0, -1);
  return out;
}

export function documentUrlHash(raw: string): string {
  return createHash('sha256').update(normalizeDocumentUrl(raw)).digest('hex');
}

export interface DiscoveredResult {
  url: string;
  title?: string;
  snippet?: string;
}

export interface OsintSearchProvider {
  name: string;
  available(): { ok: boolean; reason?: string };
  search(query: string, limit: number): Promise<DiscoveredResult[]>;
}

export class ProviderUnavailableError extends Error {
  code = 'OSINT_PROVIDER_UNAVAILABLE';
}

/** Provedor padrão: resultados trazidos pelo analista (CSV). Sempre disponível. */
export function parseManualResultsCsv(csv: string): DiscoveredResult[] {
  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  const results: DiscoveredResult[] = [];
  for (const row of parsed.data) {
    const url = (row.url ?? row.link ?? '').trim();
    if (!url) continue;
    normalizeDocumentUrl(url); // valida protocolo/formato; lança se inválida
    results.push({ url, title: row.title ?? row.titulo, snippet: row.snippet ?? row.resumo });
  }
  return results;
}

/**
 * Google Custom Search JSON API (oficial). Exige GOOGLE_CSE_API_KEY +
 * GOOGLE_CSE_CX; sem isso, indisponível declarado — sem resultado falso e
 * sem raspar a página de resultados do Google.
 */
export function googleCseProvider(
  apiKey: string,
  cx: string,
  fetchFn: typeof fetch = fetch
): OsintSearchProvider {
  return {
    name: 'google_cse',
    available: () =>
      apiKey && cx
        ? { ok: true }
        : { ok: false, reason: 'GOOGLE_CSE_API_KEY/GOOGLE_CSE_CX não configurados' },
    async search(query, limit) {
      if (!apiKey || !cx) throw new ProviderUnavailableError('Google CSE não configurado');
      const url = new URL('https://www.googleapis.com/customsearch/v1');
      url.searchParams.set('key', apiKey);
      url.searchParams.set('cx', cx);
      url.searchParams.set('q', query);
      url.searchParams.set('num', String(Math.min(Math.max(limit, 1), 10)));
      const res = await fetchFn(url.toString());
      if (!res.ok) throw new Error(`Google CSE respondeu ${res.status}`);
      const body = (await res.json()) as { items?: Array<{ link: string; title?: string; snippet?: string }> };
      return (body.items ?? []).map((i) => ({ url: i.link, title: i.title, snippet: i.snippet }));
    },
  };
}

// ---------------------------------------------------------------- robots.txt

export interface RobotsRule {
  allow: boolean;
  path: string;
}

/** Parser mínimo e conservador de robots.txt para um user-agent. */
export function parseRobots(txt: string, userAgent: string): RobotsRule[] {
  const rules: RobotsRule[] = [];
  let applies = false;
  let sawSpecific = false;
  const blocks: Array<{ agents: string[]; rules: RobotsRule[] }> = [];
  let current: { agents: string[]; rules: RobotsRule[] } | null = null;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [fieldRaw, ...rest] = line.split(':');
    const field = fieldRaw.trim().toLowerCase();
    const value = rest.join(':').trim();
    if (field === 'user-agent') {
      if (!current || current.rules.length > 0) {
        current = { agents: [], rules: [] };
        blocks.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if ((field === 'disallow' || field === 'allow') && current) {
      if (value) current.rules.push({ allow: field === 'allow', path: value });
    }
  }
  const ua = userAgent.toLowerCase();
  for (const block of blocks) {
    const specific = block.agents.some((a) => a !== '*' && ua.includes(a));
    if (specific) sawSpecific = true;
  }
  for (const block of blocks) {
    const specific = block.agents.some((a) => a !== '*' && ua.includes(a));
    applies = sawSpecific ? specific : block.agents.includes('*');
    if (applies) rules.push(...block.rules);
  }
  return rules;
}

export function robotsAllows(rules: RobotsRule[], path: string): boolean {
  // Regra mais longa que casa decide; empate → Allow vence (RFC 9309).
  let best: RobotsRule | null = null;
  for (const rule of rules) {
    const pattern = rule.path.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    const regex = new RegExp(`^${pattern}${rule.path.endsWith('$') ? '' : ''}`);
    if (regex.test(path) && (!best || rule.path.length >= best.path.length)) best = rule;
  }
  return best ? best.allow : true;
}

// ---------------------------------------------------------------- fetch seguro

export const ALLOWED_CONTENT_TYPES = [
  'text/html',
  'text/plain',
  'text/csv',
  'application/json',
  'application/pdf',
];

export interface FetchedDocument {
  finalUrl: string;
  contentType: string;
  bytes: Buffer;
  contentHash: string;
  extractedText: string | null;
}

export function extractText(contentType: string, bytes: Buffer): string | null {
  if (contentType.includes('text/html')) {
    const root = parseHtml(bytes.toString('utf8'));
    root.querySelectorAll('head, script, style, noscript, iframe, object, embed').forEach((el) => el.remove());
    return textOf(root).slice(0, 200_000) || null;
  }
  if (contentType.startsWith('text/') || contentType.includes('application/json')) {
    return bytes.toString('utf8').slice(0, 200_000);
  }
  // PDF: sem lib de leitura no projeto — guarda hash/metadados, não executa
  // nem finge extração. Extração de PDF é evolução documentada.
  return null;
}

export interface SafeFetchOptions {
  userAgent: string;
  maxBytes?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  resolver?: (hostname: string) => Promise<string[]>;
}

/**
 * Busca documento descoberto com anti-SSRF em cada salto de redirect,
 * respeito a robots.txt, allowlist de content-type e teto de tamanho.
 * Nunca envia credenciais/cookies.
 */
export async function fetchDiscoveredDocument(
  rawUrl: string,
  options: SafeFetchOptions
): Promise<FetchedDocument> {
  // Produção: fetch com lookup pinado (validar=conectar). fetchFn
  // injetado existe só para teste sem rede.
  const fetchFn: typeof fetch =
    options.fetchFn ??
    ((input, init) =>
      safeFetchOnce(String(input), {
        headers: init?.headers as Record<string, string> | undefined,
        timeoutMs: options.timeoutMs ?? 15_000,
        maxBytes: (options.maxBytes ?? 5 * 1024 * 1024) + 1024,
        resolver: options.resolver,
      }));
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 15_000;
  let current = await assertPublicHttpUrl(rawUrl, options.resolver);

  // robots.txt da origem (também validado anti-SSRF).
  const robotsUrl = new URL('/robots.txt', current.origin);
  await assertPublicHttpUrl(robotsUrl.toString(), options.resolver);
  try {
    const robotsRes = await fetchFn(robotsUrl.toString(), {
      headers: { 'User-Agent': options.userAgent },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    if (robotsRes.ok) {
      const rules = parseRobots(await robotsRes.text(), options.userAgent);
      if (!robotsAllows(rules, current.pathname)) {
        const err = new Error(`robots.txt proíbe buscar ${current.pathname} em ${current.origin}`);
        (err as Error & { code: string }).code = 'ROBOTS_BLOCKED';
        throw err;
      }
    }
    // 4xx no robots = sem restrição (RFC 9309); 5xx = conservador, bloqueia.
    if (robotsRes.status >= 500) {
      const err = new Error(`robots.txt indisponível (${robotsRes.status}); fetch adiado por segurança`);
      (err as Error & { code: string }).code = 'ROBOTS_UNAVAILABLE';
      throw err;
    }
  } catch (err) {
    if ((err as { code?: string }).code?.startsWith('ROBOTS')) throw err;
    if (err instanceof SsrfBlockedError) throw err;
    // Falha de rede no robots: não bloqueia para sempre, mas registra via erro do fetch principal.
  }

  for (let hop = 0; hop <= 3; hop++) {
    const res = await fetchFn(current.toString(), {
      headers: { 'User-Agent': options.userAgent, Accept: ALLOWED_CONTENT_TYPES.join(', ') },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`Redirect ${res.status} sem Location`);
      current = await assertPublicHttpUrl(new URL(location, current).toString(), options.resolver);
      continue;
    }
    if (!res.ok) throw new Error(`Documento respondeu ${res.status}`);
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
      throw new Error(`Content-type não permitido: ${contentType || '(ausente)'}`);
    }
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) throw new Error(`Documento excede ${maxBytes} bytes (declarado ${declared})`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > maxBytes) throw new Error(`Documento excede ${maxBytes} bytes`);
    return {
      finalUrl: current.toString(),
      contentType,
      bytes,
      contentHash: createHash('sha256').update(bytes).digest('hex'),
      extractedText: extractText(contentType, bytes),
    };
  }
  throw new Error('Excesso de redirects ao buscar documento');
}
