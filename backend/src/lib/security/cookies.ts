import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Sessão por cookie (Fase 6): o frontend não guarda mais token em
 * localStorage (legível por qualquer XSS). O token de sessão vai em cookie
 * httpOnly; clientes de API continuam podendo usar Bearer (sem cookie,
 * logo sem CSRF). Escrita autenticada por cookie exige o header
 * X-CSRF-Token com o valor do cookie `gov_csrf` (double-submit): o valor é
 * HMAC(segredo, sessionId), impossível de forjar sem o segredo e ilegível
 * cross-origin — um site atacante não consegue nem ler nem fabricar.
 */
export const SESSION_COOKIE = 'gov_session';
export const CSRF_COOKIE = 'gov_csrf';
export const CSRF_HEADER = 'x-csrf-token';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

export interface CookieOptions {
  maxAgeSeconds: number;
  secure: boolean;
  httpOnly: boolean;
}

export function serializeCookie(name: string, value: string, opts: CookieOptions): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeSeconds))}`,
    'SameSite=Lax',
  ];
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(name: string, secure: boolean, httpOnly: boolean): string {
  return serializeCookie(name, '', { maxAgeSeconds: 0, secure, httpOnly });
}

export function csrfTokenForSession(secret: string, sessionId: string): string {
  return createHmac('sha256', secret).update(`csrf:${sessionId}`).digest('base64url');
}

export function csrfMatches(secret: string, sessionId: string, presented: string | undefined): boolean {
  if (!presented) return false;
  const expected = Buffer.from(csrfTokenForSession(secret, sessionId));
  const given = Buffer.from(presented);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
