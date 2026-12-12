import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { verifyPassword } from './password';
import { hashToken, issueToken } from './token';
import { publicUser, type AuthStore } from './auth.types';

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(256),
});

// Hash válido de senha descartável: login de e-mail inexistente paga o mesmo
// custo de scrypt que o de senha errada (anti enumeração por timing).
const DUMMY_HASH =
  'scrypt$131072$8$1$yUs1UO5FNFl722M0wwIlXg$mLbH2WTbuXWjH8gPTPPHipzfIQ9aWEjiKepuLFF4MpVE_W45_PTiI-JyfoAUvS8RLY3vVnLAGX9CtUtkzZQgfg';

export interface AuthRoutesOptions {
  store: AuthStore;
  secret: string;
  tokenTtlSeconds: number;
}

export async function authRoutes(app: FastifyInstance, options: AuthRoutesOptions) {
  app.post('/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'VALIDATION_ERROR', message: 'E-mail e senha são obrigatórios' });
    }
    const email = parsed.data.email.trim().toLowerCase();
    const user = await options.store.findUserByEmail(email);
    const passwordOk = await verifyPassword(
      parsed.data.password,
      user?.passwordHash ?? DUMMY_HASH
    );
    if (!user || !user.isActive || !passwordOk) {
      return reply.status(401).send({ error: 'INVALID_CREDENTIALS', message: 'E-mail ou senha inválidos' });
    }

    const sessionId = randomUUID();
    const { token, expiresAt } = issueToken(
      { userId: user.id, email: user.email, role: user.role, sessionId },
      options.secret,
      options.tokenTtlSeconds
    );
    await options.store.createSession({
      id: sessionId,
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt,
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 512),
    });

    return reply.send({
      token,
      tokenType: 'Bearer',
      expiresAt: expiresAt.toISOString(),
      user: publicUser(user),
    });
  });

  app.get('/me', async (req, reply) => {
    if (!req.authUser) {
      return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Autenticação necessária' });
    }
    return reply.send({ user: publicUser(req.authUser) });
  });

  app.post('/logout', async (req, reply) => {
    if (!req.authUser) {
      return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Autenticação necessária' });
    }
    await options.store.revokeSession(req.authUser.sessionId);
    return reply.send({ success: true });
  });
}
