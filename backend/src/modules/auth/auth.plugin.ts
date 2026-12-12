import { createHash } from 'node:crypto';
import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { env } from '../../config/env';
import { metrics } from '../../lib/metrics';
import { getRedis, redisAvailable } from '../../lib/redis';
import {
  CSRF_HEADER,
  SESSION_COOKIE,
  csrfMatches,
  parseCookies,
} from '../../lib/security/cookies';
import { SharedRateLimiter } from '../../lib/security/rate-limit';
import { canAccess, requiredAccess } from './rbac';
import { hashToken, verifyToken } from './token';
import type { AuthenticatedUser, AuthStore } from './auth.types';

export interface AuthPluginOptions {
  store: AuthStore;
  secret: string;
  rateLimit: {
    windowMs: number;
    readPerIp: number;
    writePerIp: number;
    writePerUser: number;
    loginPerIp: number;
    loginWindowMs: number;
    mappingPerIp: number;
    mappingWindowMs: number;
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
    authVia?: 'bearer' | 'cookie';
    rateLimitMode?: string;
  }
}

function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

/** Bearer (API) tem precedência; cookie httpOnly é o caminho do frontend. */
function requestToken(req: FastifyRequest): { token: string; via: 'bearer' | 'cookie' } | null {
  const bearer = bearerToken(req);
  if (bearer) return { token: bearer, via: 'bearer' };
  const cookie = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (cookie) return { token: cookie, via: 'cookie' };
  return null;
}

async function authenticate(
  req: FastifyRequest,
  options: AuthPluginOptions
): Promise<AuthenticatedUser | null> {
  const presented = requestToken(req);
  if (!presented) return null;
  const { token } = presented;
  req.authVia = presented.via;
  const claims = verifyToken(token, options.secret);
  if (!claims) return null;
  const session = await options.store.findSession(claims.sid);
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() <= Date.now() ||
    session.userId !== claims.sub ||
    session.tokenHash !== hashToken(token)
  ) {
    return null;
  }
  const user = await options.store.findUserById(claims.sub);
  if (!user || !user.isActive) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    sessionId: session.id,
  };
}

/** Disparo público de mapeamento (sem login): start/retry do botão único. */
export function isPublicMappingTrigger(method: string, path: string): boolean {
  return (
    method.toUpperCase() === 'POST' &&
    (/^\/api\/mapping\/municipalities\/[^/]+\/start$/.test(path) ||
      /^\/api\/mapping\/runs\/[^/]+\/retry$/.test(path))
  );
}

/**
 * IP de visitante nunca vai em texto puro para chave de rate limit nem
 * para a auditoria do disparo público: só hash com sal (segredo do app).
 */
export function hashIp(ip: string, secret: string): string {
  return createHash('sha256').update(`${secret}:${ip}`).digest('hex').slice(0, 32);
}

function sendRateLimited(reply: FastifyReply, retryAfterSeconds: number, limit: number) {
  return reply
    .header('Retry-After', String(retryAfterSeconds))
    .header('X-RateLimit-Limit', String(limit))
    .header('X-RateLimit-Remaining', '0')
    .status(429)
    .send({ error: 'RATE_LIMITED', message: 'Muitas requisições. Tente novamente em instantes.' });
}

export const authPlugin = fp(async (app: FastifyInstance, options: AuthPluginOptions) => {
  // Contador compartilhado via Redis quando disponível; fallback memória
  // declarado no header X-RateLimit-Mode (Fase 6).
  const limiter = new SharedRateLimiter(() =>
    redisAvailable() ? (getRedis() as never) : null
  );
  const pruneTimer = setInterval(() => limiter.prune(), 60_000);
  pruneTimer.unref?.();
  app.addHook('onClose', async () => clearInterval(pruneTimer));

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Resource-Policy', 'same-site');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // API só devolve JSON: CSP fechada. HSTS só faz sentido sob HTTPS
    // (produção atrás do proxy TLS ou X-Forwarded-Proto: https).
    reply.header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
    if (env.isProduction || req.headers['x-forwarded-proto'] === 'https') {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    reply.header('X-Request-Id', req.id);

    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/health') && path !== '/metrics') return;

    const isLogin = path === '/api/auth/login' && req.method === 'POST';
    const isMappingTrigger = isPublicMappingTrigger(req.method, path);
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const ipResult = isLogin
      ? await limiter.check(`login:ip:${req.ip}`, options.rateLimit.loginPerIp, options.rateLimit.loginWindowMs)
      : isMappingTrigger
        ? await limiter.check(
            `mapping:ip:${hashIp(req.ip, options.secret)}`,
            options.rateLimit.mappingPerIp,
            options.rateLimit.mappingWindowMs
          )
        : await limiter.check(
          `${isWrite ? 'write' : 'read'}:ip:${req.ip}`,
          isWrite ? options.rateLimit.writePerIp : options.rateLimit.readPerIp,
          options.rateLimit.windowMs
        );
    reply.header('X-RateLimit-Limit', String(ipResult.limit));
    reply.header('X-RateLimit-Remaining', String(ipResult.remaining));
    reply.header('X-RateLimit-Reset', String(Math.ceil(ipResult.resetAt / 1000)));
    req.rateLimitMode = limiter.mode();
    reply.header('X-RateLimit-Mode', limiter.mode());
    if (!ipResult.allowed) return sendRateLimited(reply, ipResult.retryAfterSeconds, ipResult.limit);

    const access = requiredAccess(req.method, path);
    let user: AuthenticatedUser | null = null;
    try {
      user = await authenticate(req, options);
    } catch (err) {
      req.log.error({ err }, 'Falha ao validar sessão');
      if (access !== 'public') {
        return reply.status(503).send({
          error: 'AUTH_UNAVAILABLE',
          message: 'Serviço de autenticação indisponível',
        });
      }
    }
    if (user) {
      req.authUser = user;
      if (isWrite) {
        const userResult = await limiter.check(
          `write:user:${user.id}`,
          options.rateLimit.writePerUser,
          options.rateLimit.windowMs
        );
        if (!userResult.allowed) {
          return sendRateLimited(reply, userResult.retryAfterSeconds, userResult.limit);
        }
      }
    }

    // CSRF: escrita autenticada por cookie exige X-CSRF-Token válido
    // (double-submit com HMAC da sessão). Bearer é imune e isento.
    if (user && req.authVia === 'cookie' && isWrite && path !== '/api/auth/login') {
      const presented = req.headers[CSRF_HEADER];
      if (!csrfMatches(options.secret, user.sessionId, Array.isArray(presented) ? presented[0] : presented)) {
        return reply.status(403).send({
          error: 'CSRF_TOKEN_INVALID',
          message: 'Token CSRF ausente ou inválido',
        });
      }
    }

    if (access !== 'public' && !user) {
      return reply.status(401).send({
        error: 'UNAUTHORIZED',
        message: 'Autenticação necessária',
      });
    }
    if (!canAccess(user?.role, access)) {
      return reply.status(403).send({
        error: 'FORBIDDEN',
        message: 'Seu papel não permite esta operação',
      });
    }
  });

  // Auditoria de ações sensíveis: escrita e login. Nunca registra corpo,
  // senha ou token — só quem, o quê, onde e o resultado.
  app.addHook('onResponse', async (req, reply) => {
    const route = (req as { routeOptions?: { url?: string } }).routeOptions?.url ?? 'unmatched';
    metrics.observeHttp(req.method, route, reply.statusCode, reply.elapsedTime ?? 0);
    const path = req.url.split('?')[0];
    const sensitive = req.method !== 'GET' && req.method !== 'HEAD' && path.startsWith('/api/');
    if (!sensitive) return;
    try {
      // Disparo público de mapeamento: auditoria sem dado pessoal
      // desnecessário — IP só como hash com sal, sem user-agent.
      const publicMapping = isPublicMappingTrigger(req.method, path);
      await options.store.recordAudit({
        userId: req.authUser?.id ?? null,
        action:
          path === '/api/auth/login'
            ? 'auth.login'
            : publicMapping
              ? path.endsWith('/retry')
                ? 'mapping.public_retry'
                : 'mapping.public_start'
              : 'http.write',
        resource: path.split('/').slice(0, 3).join('/'),
        method: req.method,
        path,
        statusCode: reply.statusCode,
        ip: publicMapping ? `sha256:${hashIp(req.ip, options.secret)}` : req.ip,
        userAgent: publicMapping ? undefined : req.headers['user-agent'],
      });
    } catch (err) {
      req.log.error({ err }, 'Falha ao registrar auditoria');
    }
  });
});
