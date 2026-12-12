import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Role } from './auth.types';

export interface TokenClaims {
  sub: string;
  email: string;
  role: Role;
  sid: string;
  jti: string;
  iat: number;
  exp: number;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(data: string, secret: string): string {
  return createHmac('sha256', secret).update(data).digest('base64url');
}

/** JWT HS256 assinado com HMAC-SHA256 (node:crypto, sem dependência nova). */
export function issueToken(
  input: { userId: string; email: string; role: Role; sessionId: string },
  secret: string,
  ttlSeconds: number,
  now = new Date()
): { token: string; expiresAt: Date; claims: TokenClaims } {
  const iat = Math.floor(now.getTime() / 1000);
  const claims: TokenClaims = {
    sub: input.userId,
    email: input.email,
    role: input.role,
    sid: input.sessionId,
    jti: randomUUID(),
    iat,
    exp: iat + ttlSeconds,
  };
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify(claims));
  const token = `${header}.${payload}.${sign(`${header}.${payload}`, secret)}`;
  return { token, expiresAt: new Date(claims.exp * 1000), claims };
}

export function verifyToken(token: string, secret: string, now = new Date()): TokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  let headerJson: { alg?: string; typ?: string };
  let claims: TokenClaims;
  try {
    headerJson = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (headerJson.alg !== 'HS256' || headerJson.typ !== 'JWT') return null;
  const expected = Buffer.from(sign(`${header}.${payload}`, secret));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  if (!claims.sub || !claims.sid || !claims.exp) return null;
  if (claims.exp <= Math.floor(now.getTime() / 1000)) return null;
  if (!['admin', 'analyst', 'viewer'].includes(claims.role)) return null;
  return claims;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
