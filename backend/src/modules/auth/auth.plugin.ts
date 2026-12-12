import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { RateLimiter } from '../../lib/security/rate-limit';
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
  };
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthenticatedUser;
  }
}

function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice('Bearer '.length).trim() || null;
}

async function authenticate(
  req: FastifyRequest,
  options: AuthPluginOptions
): Promise<AuthenticatedUser | null> {
  const token = bearerToken(req);
  if (!token) return null;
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

function sendRateLimited(reply: FastifyReply, retryAfterSeconds: number, limit: number) {
  return reply
    .header('Retry-After', String(retryAfterSeconds))
    .header('X-RateLimit-Limit', String(limit))
    .header('X-RateLimit-Remaining', '0')
    .status(429)
    .send({ error: 'RATE_LIMITED', message: 'Muitas requisições. Tente novamente em instantes.' });
}

export const authPlugin = fp(async (app: FastifyInstance, options: AuthPluginOptions) => {
  const limiter = new RateLimiter();
  const pruneTimer = setInterval(() => limiter.prune(), 60_000);
  pruneTimer.unref?.();
  app.addHook('onClose', async () => clearInterval(pruneTimer));

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Resource-Policy', 'same-site');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/') && !path.startsWith('/health')) return;

    const isLogin = path === '/api/auth/login' && req.method === 'POST';
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const ipResult = isLogin
      ? limiter.check(`login:ip:${req.ip}`, options.rateLimit.loginPerIp, options.rateLimit.loginWindowMs)
      : limiter.check(
          `${isWrite ? 'write' : 'read'}:ip:${req.ip}`,
          isWrite ? options.rateLimit.writePerIp : options.rateLimit.readPerIp,
          options.rateLimit.windowMs
        );
    reply.header('X-RateLimit-Limit', String(ipResult.limit));
    reply.header('X-RateLimit-Remaining', String(ipResult.remaining));
    reply.header('X-RateLimit-Reset', String(Math.ceil(ipResult.resetAt / 1000)));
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
        const userResult = limiter.check(
          `write:user:${user.id}`,
          options.rateLimit.writePerUser,
          options.rateLimit.windowMs
        );
        if (!userResult.allowed) {
          return sendRateLimited(reply, userResult.retryAfterSeconds, userResult.limit);
        }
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
    const path = req.url.split('?')[0];
    const sensitive = req.method !== 'GET' && req.method !== 'HEAD' && path.startsWith('/api/');
    if (!sensitive) return;
    try {
      await options.store.recordAudit({
        userId: req.authUser?.id ?? null,
        action: path === '/api/auth/login' ? 'auth.login' : 'http.write',
        resource: path.split('/').slice(0, 3).join('/'),
        method: req.method,
        path,
        statusCode: reply.statusCode,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
      });
    } catch (err) {
      req.log.error({ err }, 'Falha ao registrar auditoria');
    }
  });
});
