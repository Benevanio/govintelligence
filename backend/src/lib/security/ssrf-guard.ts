import dns from 'dns/promises';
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
 * Limitação conhecida: há uma janela TOCTOU entre esta resolução e a
 * conexão do cliente HTTP (DNS rebinding). Mitigação completa exige
 * conectar no IP validado com Host/SNI preservados; fica registrada como
 * débito em docs/AUDITORIA.md. Redirects para destinos privados também
 * precisam de atenção: quem chama deve limitar maxRedirects.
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
