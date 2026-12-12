jest.mock('../database/prisma', () => ({
  prisma: {
    $queryRaw: jest.fn(async () => [{ '?column?': 1 }]),
    $disconnect: jest.fn(async () => undefined),
  },
}));

import { buildApp } from '../app';
import { shouldSeedSampleData } from '../database/seed-config';
import { resolveAuthSecret } from '../config/env';
import { RateLimiter } from '../lib/security/rate-limit';
import { hashPassword, verifyPassword } from '../modules/auth/password';
import { canAccess, requiredAccess } from '../modules/auth/rbac';
import { issueToken, verifyToken } from '../modules/auth/token';
import type { AuthStore, AuthUser, AuditEntry } from '../modules/auth/auth.types';

const SECRET = 'test-secret-with-at-least-32-characters!!';

function makeStore(users: AuthUser[]) {
  const sessions = new Map<string, any>();
  const audits: AuditEntry[] = [];
  const store: AuthStore = {
    findUserByEmail: async (email) => users.find((u) => u.email === email) ?? null,
    findUserById: async (id) => users.find((u) => u.id === id) ?? null,
    createSession: async (s) => {
      sessions.set(s.id, { ...s, revokedAt: null });
    },
    findSession: async (id) => sessions.get(id) ?? null,
    revokeSession: async (id) => {
      const s = sessions.get(id);
      if (s) s.revokedAt = new Date();
    },
    recordAudit: async (entry) => {
      audits.push(entry);
    },
  };
  return { store, sessions, audits };
}

describe('password (scrypt)', () => {
  it('hash e verificação, senha errada rejeitada', async () => {
    const hash = await hashPassword('senha-forte-de-teste');
    expect(hash.startsWith('scrypt$131072$8$1$')).toBe(true);
    expect(await verifyPassword('senha-forte-de-teste', hash)).toBe(true);
    expect(await verifyPassword('outra-senha', hash)).toBe(false);
    expect(await verifyPassword('senha-forte-de-teste', 'lixo')).toBe(false);
  });
});

describe('token JWT HS256', () => {
  it('emite e verifica; adulterado e expirado são rejeitados', () => {
    const { token } = issueToken(
      { userId: 'u1', email: 'a@b.com', role: 'admin', sessionId: 's1' },
      SECRET,
      3600
    );
    expect(verifyToken(token, SECRET)?.sub).toBe('u1');
    expect(verifyToken(token, 'outro-segredo-com-32-caracteres-000')).toBeNull();
    const [h, p] = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ sub: 'u1', email: 'a@b.com', role: 'admin', sid: 's1', exp: 9999999999 })
    ).toString('base64url');
    expect(verifyToken(`${h}.${forgedPayload}.${token.split('.')[2]}`, SECRET)).toBeNull();
    expect(p.length).toBeGreaterThan(0);
    const expired = issueToken(
      { userId: 'u1', email: 'a@b.com', role: 'viewer', sessionId: 's2' },
      SECRET,
      -10
    );
    expect(verifyToken(expired.token, SECRET)).toBeNull();
  });
});

describe('RBAC policy', () => {
  it('leitura pública vs escrita protegida', () => {
    expect(requiredAccess('GET', '/api/municipalities')).toBe('public');
    expect(requiredAccess('GET', '/api/catalog')).toBe('public');
    expect(requiredAccess('GET', '/health')).toBe('public');
    expect(requiredAccess('POST', '/api/collections')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('POST', '/api/imports')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('DELETE', '/api/municipalities/1')).toEqual(['admin']);
    expect(requiredAccess('GET', '/api/logs')).toEqual(['admin']);
    expect(requiredAccess('GET', '/api/catalog/alerts/list')).toBe('public'); // Seção 19: alertas públicos
    expect(requiredAccess('PATCH', '/api/catalog/alerts/1/acknowledge')).toEqual(['admin', 'analyst']);
    expect(canAccess('viewer', ['admin', 'analyst'])).toBe(false);
    expect(canAccess('analyst', ['admin', 'analyst'])).toBe(true);
    expect(canAccess(undefined, 'public')).toBe(true);
  });
});

describe('rate limiter', () => {
  it('bloqueia após o limite e libera na janela seguinte', () => {
    let now = 1_000_000;
    const limiter = new RateLimiter(() => now);
    expect(limiter.check('k', 2, 60_000).allowed).toBe(true);
    expect(limiter.check('k', 2, 60_000).allowed).toBe(true);
    const blocked = limiter.check('k', 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    now += 61_000;
    expect(limiter.check('k', 2, 60_000).allowed).toBe(true);
  });
});

describe('seed e segredo', () => {
  it('sample data só com flag e fora de produção', () => {
    expect(shouldSeedSampleData({} as NodeJS.ProcessEnv)).toBe(false);
    expect(shouldSeedSampleData({ SEED_SAMPLE_DATA: 'true' } as NodeJS.ProcessEnv)).toBe(true);
    expect(
      shouldSeedSampleData({ SEED_SAMPLE_DATA: 'true', NODE_ENV: 'production' } as NodeJS.ProcessEnv)
    ).toBe(false);
  });

  it('produção sem segredo forte falha', () => {
    expect(() => resolveAuthSecret('production', '', () => 'x'.repeat(40))).toThrow(/AUTH_SECRET/);
    expect(() => resolveAuthSecret('production', 'curto', () => 'x'.repeat(40))).toThrow(/AUTH_SECRET/);
    expect(resolveAuthSecret('production', 'a'.repeat(40), () => 'y')).toBe('a'.repeat(40));
    expect(resolveAuthSecret('development', '', () => 'efemero')).toBe('efemero');
  });
});

describe('auth nas rotas (inject, sem banco)', () => {
  it('login, me, RBAC, logout revoga sessão e auditoria registra', async () => {
    const passwordHash = await hashPassword('senha-do-analista-123');
    const analyst: AuthUser = {
      id: 'u-analyst',
      email: 'analista@exemplo.com',
      name: 'Analista',
      role: 'analyst',
      isActive: true,
      passwordHash,
    };
    const viewer: AuthUser = { ...analyst, id: 'u-viewer', email: 'viewer@exemplo.com', role: 'viewer' };
    const { store, audits } = makeStore([analyst, viewer]);
    const app = await buildApp({ authStore: store, authSecret: SECRET, logger: false });

    try {
      // escrita sem login -> 401
      const anon = await app.inject({ method: 'POST', url: '/api/collections', payload: {} });
      expect(anon.statusCode).toBe(401);

      // senha errada -> 401 genérico
      const wrong = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: analyst.email, password: 'errada' },
      });
      expect(wrong.statusCode).toBe(401);

      // login ok
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: analyst.email, password: 'senha-do-analista-123' },
      });
      expect(login.statusCode).toBe(200);
      const { token, user } = login.json();
      expect(user.role).toBe('analyst');
      expect(token.split('.')).toHaveLength(3);

      const me = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json().user.email).toBe(analyst.email);

      // analyst não acessa logs (admin)
      const logs = await app.inject({
        method: 'GET',
        url: '/api/logs',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(logs.statusCode).toBe(403);

      // viewer não escreve
      const viewerLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: viewer.email, password: 'senha-do-analista-123' },
      });
      const viewerToken = viewerLogin.json().token;
      const viewerWrite = await app.inject({
        method: 'POST',
        url: '/api/collections',
        headers: { authorization: `Bearer ${viewerToken}` },
        payload: {},
      });
      expect(viewerWrite.statusCode).toBe(403);

      // headers de segurança presentes
      expect(me.headers['x-content-type-options']).toBe('nosniff');
      expect(me.headers['x-frame-options']).toBe('DENY');

      // logout revoga: mesmo token não vale mais
      const logout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(logout.statusCode).toBe(200);
      const meAfter = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(meAfter.statusCode).toBe(401);

      // auditoria registrou login/escrita sem senha/token
      expect(audits.some((a) => a.action === 'auth.login')).toBe(true);
      expect(JSON.stringify(audits)).not.toContain('senha-do-analista-123');
      expect(JSON.stringify(audits)).not.toContain(token);
    } finally {
      await app.close();
    }
  });

  it('rate limit de login por IP retorna 429', async () => {
    const { store } = makeStore([]);
    const app = await buildApp({
      authStore: store,
      authSecret: SECRET,
      logger: false,
      rateLimit: { loginPerIp: 2 },
    });
    try {
      const payload = { email: 'ninguem@exemplo.com', password: 'qualquer' };
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload })).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload })).statusCode).toBe(401);
      const blocked = await app.inject({ method: 'POST', url: '/api/auth/login', payload });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.headers['retry-after']).toBeDefined();
    } finally {
      await app.close();
    }
  });
});
