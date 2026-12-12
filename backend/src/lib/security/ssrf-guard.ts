import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import net from 'net';

/**
 * Proteção anti-SSRF para qualquer URL que o servidor vai buscar a pedido
 * de um usuário (probe de portal, health check de API do catálogo).
 *
 * Regras:
 * - só http/https, sem credenciais embutidas na URL;
 * - hostname não pode ser localhost nem terminar em .local/.internal;
 * - se o hostname já é um IP, ele não pode ser privado/reservado;
 * - o DNS é resolvido e TODOS os endereços precisam ser públicos
 *   (bloqueia 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16 — inclui o
 *   metadata 169.254.169.254 —, ::1, fe80::/10, fc00::/7, etc.).
 *
 * Fase 6 — TOCTOU/rebinding: além da validação prévia, a conexão usa
 * `createPinnedLookup` como função `lookup` do socket: o DNS é resolvido
 * e validado no momento da conexão e o socket conecta exatamente no IP
 * validado (Host/SNI/certificado continuam pelo hostname original).
 * Não há segunda resolução entre validar e conectar. Redirects são
 * seguidos manualmente pelos clientes (portalHttp, fetch OSINT), com
 * esta guarda + lookup pinado reaplicados em cada salto.
 */

export class SsrfBlockedError extends Error {
  code = 'SSRF_BLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'SsrfBlockedError';
  }
}

export type DnsResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: DnsResolver = async (hostname) => {
  const records = await dns.lookup(hostname, { all: true });
  return records.map((r) => r.address);
};

export async function assertPublicHttpUrl(
  rawUrl: string,
  resolver: DnsResolver = defaultResolver
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(`URL inválida: ${rawUrl}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(`Protocolo não permitido: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new SsrfBlockedError('URL com credenciais embutidas não é permitida');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new SsrfBlockedError(`Hostname interno bloqueado: ${hostname}`);
  }

  if (net.isIP(hostname)) {
    if (!isPublicIp(hostname)) {
      throw new SsrfBlockedError(`IP não público bloqueado: ${hostname}`);
    }
    return parsed;
  }

  let addresses: string[];
  try {
    addresses = await resolver(hostname);
  } catch {
    throw new SsrfBlockedError(`DNS não resolveu o host: ${hostname}`);
  }
  if (addresses.length === 0) {
    throw new SsrfBlockedError(`DNS sem endereços para o host: ${hostname}`);
  }
  for (const address of addresses) {
    if (!isPublicIp(address)) {
      throw new SsrfBlockedError(
        `Host ${hostname} resolve para IP não público (${address}); bloqueado`
      );
    }
  }

  return parsed;
}

export function isPublicIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPublicIpv4(ip);
  if (version === 6) return isPublicIpv6(ip);
  return false;
}

function isPublicIpv4(ip: string): boolean {
  const [a, b] = ip.split('.').map((n) => Number.parseInt(n, 10));
  if (a === 0) return false; // 0.0.0.0/8
  if (a === 10) return false; // privado
  if (a === 127) return false; // loopback
  if (a === 169 && b === 254) return false; // link-local + metadata cloud
  if (a === 172 && b >= 16 && b <= 31) return false; // privado
  if (a === 192 && b === 168) return false; // privado
  if (a === 192 && b === 0) return false; // 192.0.0.0/24 reservado (inclui TEST-NET parcial)
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmark
  if (a === 198 && b === 51) return false; // TEST-NET-2
  if (a === 203 && b === 0) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast/reservado
  return true;
}

function isPublicIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return false; // loopback/unspecified
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return false; // fe80::/10 link-local
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return false; // fc00::/7 unique local
  if (lower.startsWith('ff')) return false; // multicast
  if (lower.startsWith('2001:db8')) return false; // documentação
  // IPv4 mapeado ::ffff:a.b.c.d — validar o IPv4 embutido
  const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPublicIpv4(mapped[1]);
  return true;
}


// ------------------------------------------------- lookup pinado (Fase 6)

export type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | Array<{ address: string; family: number }>,
  family?: number
) => void;

/**
 * Função `lookup` compatível com net.connect/http.Agent que resolve o
 * hostname, valida que TODOS os endereços são públicos e só então entrega
 * um endereço validado ao socket. É a mitigação real de DNS rebinding:
 * validar e conectar usam a mesma resolução.
 */
export function createPinnedLookup(resolver: DnsResolver = defaultResolver) {
  return (hostname: string, options: unknown, callback?: LookupCallback): void => {
    const cb = (typeof options === 'function' ? options : callback) as LookupCallback;
    const opts = (typeof options === 'object' && options !== null ? options : {}) as {
      all?: boolean;
      family?: number;
    };
    const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const fail = (message: string) =>
      cb(Object.assign(new SsrfBlockedError(message), { code: 'SSRF_BLOCKED' }));

    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      fail(`Hostname interno bloqueado: ${host}`);
      return;
    }
    if (net.isIP(host)) {
      if (!isPublicIp(host)) return fail(`IP não público bloqueado: ${host}`);
      const family = net.isIP(host);
      if (opts.all) cb(null, [{ address: host, family }]);
      else cb(null, host, family);
      return;
    }
    resolver(host)
      .then((addresses) => {
        if (addresses.length === 0) return fail(`DNS sem endereços para o host: ${host}`);
        for (const address of addresses) {
          if (!isPublicIp(address)) {
            return fail(`Host ${host} resolve para IP não público (${address}); bloqueado`);
          }
        }
        const usable = opts.family
          ? addresses.filter((a) => net.isIP(a) === opts.family)
          : addresses;
        const chosen = usable.length > 0 ? usable : addresses;
        if (opts.all) {
          cb(null, chosen.map((address) => ({ address, family: net.isIP(address) })));
        } else {
          cb(null, chosen[0], net.isIP(chosen[0]));
        }
      })
      .catch((err) => {
        if (err instanceof SsrfBlockedError) return fail(err.message);
        cb(
          Object.assign(new Error(`DNS não resolveu o host: ${host}`), {
            code: 'ENOTFOUND',
            cause: err,
          })
        );
      });
  };
}

/** Agents HTTP/HTTPS cujas conexões só vão para IPs públicos validados. */
export function createSafeAgents(
  agentOpts: http.AgentOptions = {},
  resolver: DnsResolver = defaultResolver
): { httpAgent: http.Agent; httpsAgent: https.Agent } {
  const lookup = createPinnedLookup(resolver);
  return {
    httpAgent: new http.Agent({ ...agentOpts, lookup } as http.AgentOptions),
    httpsAgent: new https.Agent({ ...agentOpts, lookup } as https.AgentOptions),
  };
}

export interface SafeFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  resolver?: DnsResolver;
}

/**
 * Fetch de um único salto (sem seguir redirect) sobre http/https nativos,
 * com lookup pinado. Quem chama valida cada redirect com
 * assertPublicHttpUrl e chama de novo — destino de redirect nunca é
 * buscado sem validação. Retorna Response padrão (undici/global).
 */
export async function safeFetchOnce(rawUrl: string, init: SafeFetchInit = {}): Promise<Response> {
  const url = await assertPublicHttpUrl(rawUrl, init.resolver);
  const lookup = createPinnedLookup(init.resolver);
  const lib = url.protocol === 'https:' ? https : http;
  const maxBytes = init.maxBytes ?? 20 * 1024 * 1024;
  return new Promise<Response>((resolve, reject) => {
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port ? Number(url.port) : undefined,
        path: `${url.pathname}${url.search}`,
        method: init.method ?? 'GET',
        headers: init.headers,
        lookup,
        // SNI e validação do certificado pelo hostname original, mesmo
        // conectando no IP validado entregue pelo lookup.
        servername: url.protocol === 'https:' ? url.hostname : undefined,
        timeout: init.timeoutMs ?? 15_000,
        signal: init.signal,
      } as https.RequestOptions,
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy(new Error(`Resposta excede ${maxBytes} bytes`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) v.forEach((item) => headers.append(k, item));
            else if (v !== undefined) headers.set(k, v);
          }
          const status = res.statusCode ?? 502;
          const nullBody = status === 204 || status === 304 || (status >= 100 && status < 200);
          resolve(
            new Response(nullBody ? null : Buffer.concat(chunks), {
              status,
              statusText: res.statusMessage,
              headers,
            })
          );
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => req.destroy(new Error('Timeout na requisição segura')));
    req.on('error', reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}
