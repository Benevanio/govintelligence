jest.mock('../database/prisma', () => ({
  prisma: {
    $queryRaw: jest.fn(async () => [{ '?column?': 1 }]),
    $disconnect: jest.fn(async () => undefined),
    alert: {
      upsert: jest.fn(async () => ({})),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
  },
}));
jest.mock('../lib/redis', () => ({
  getRedis: () => null,
  redisAvailable: () => false,
  redisPing: async () => ({ ok: true }),
  redisLastError: () => null,
  closeRedis: async () => undefined,
  redactRedisUrl: (u: string) => u,
}));

import { buildApp } from '../app';
import { TtlCache } from '../lib/cache';
import { MetricsRegistry } from '../lib/metrics';
import { parsePagination } from '../lib/pagination';
import { SharedRateLimiter } from '../lib/security/rate-limit';
import { createPinnedLookup } from '../lib/security/ssrf-guard';
import { DegradationWatcher } from '../modules/health/degradation';
import { hashPassword } from '../modules/auth/password';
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

describe('SSRF lookup pinado (TOCTOU/rebinding)', () => {
  const lookupWith = (addresses: string[]) =>
    createPinnedLookup(async () => addresses) as unknown as (
      host: string,
      opts: object,
      cb: (err: Error | null, address?: unknown, family?: number) => void
    ) => void;

  it('entrega só IP público validado', async () => {
    const result = await new Promise((resolve, reject) => {
      lookupWith(['93.184.216.34'])('exemplo.gov.br', {}, (err, address, family) =>
        err ? reject(err) : resolve({ address, family })
      );
    });
    expect(result).toEqual({ address: '93.184.216.34', family: 4 });
  });

  it('rebinding para IP privado é bloqueado na conexão', async () => {
    const err = await new Promise<Error | null>((resolve) => {
      lookupWith(['169.254.169.254'])('exemplo.gov.br', {}, (e) => resolve(e));
    });
    expect(err?.message).toMatch(/não público/);
  });

  it('mistura público+privado bloqueia (todos precisam ser públicos)', async () => {
    const err = await new Promise<Error | null>((resolve) => {
      lookupWith(['8.8.8.8', '10.0.0.1'])('exemplo.gov.br', { all: true }, (e) => resolve(e));
    });
    expect(err).not.toBeNull();
  });

  it('hostname interno e IP literal privado bloqueados sem DNS', async () => {
    for (const host of ['localhost', 'db.internal', '127.0.0.1', '192.168.0.10']) {
      const err = await new Promise<Error | null>((resolve) => {
        lookupWith(['8.8.8.8'])(host, {}, (e) => resolve(e));
      });
      expect(err).not.toBeNull();
    }
  });
});

describe('rate limiter compartilhado', () => {
  it('usa Redis (Lua) quando disponível e declara o modo', async () => {
    let count = 0;
    const fakeRedis = {
      eval: async () => [++count, 60_000] as [number, number],
    };
    const limiter = new SharedRateLimiter(() => fakeRedis);
    expect((await limiter.check('k', 2, 60_000)).allowed).toBe(true);
    expect((await limiter.check('k', 2, 60_000)).allowed).toBe(true);
    expect((await limiter.check('k', 2, 60_000)).allowed).toBe(false);
    expect(limiter.mode()).toBe('redis');
  });

  it('fallback memória declarado quando Redis cai', async () => {
    const broken = {
      eval: async () => {
        throw new Error('redis down');
      },
    };
    const limiter = new SharedRateLimiter(() => broken);
    expect((await limiter.check('k', 1, 60_000)).allowed).toBe(true);
    expect((await limiter.check('k', 1, 60_000)).allowed).toBe(false);
    expect(limiter.mode()).toBe('memory');
  });
});

describe('cache TTL e paginação', () => {
  it('cache em memória expira pelo TTL', async () => {
    let now = 1_000;
    const cache = new TtlCache(() => now);
    await cache.set('k', { v: 1 }, 60);
    expect(await cache.get('k')).toEqual({ v: 1 });
    expect(cache.mode()).toBe('memory'); // Redis mockado indisponível
    now += 61_000;
    expect(await cache.get('k')).toBeNull();
  });

  it('limit tem teto de 200 e page mínimo 1', () => {
    expect(parsePagination({ page: '0', limit: '100000' })).toEqual({
      page: 1,
      limit: 200,
      skip: 0,
    });
    expect(parsePagination({ page: '3', limit: '20' }).skip).toBe(40);
    expect(parsePagination({}).limit).toBe(20);
  });
});

describe('métricas e degradação', () => {
  it('render Prometheus com contadores e gauges', () => {
    const registry = new MetricsRegistry();
    registry.observeHttp('GET', '/api/dashboard/overview', 200, 12);
    registry.observeHttp('GET', '/api/dashboard/overview', 429, 3);
    const text = registry.render({ databaseUp: true, redisUp: false, rateLimitMode: 'memory' });
    expect(text).toContain('gov_http_requests_total{method="GET",route="/api/dashboard/overview"} 2');
    expect(text).toContain('gov_rate_limited_total 1');
    expect(text).toContain('gov_dependency_up{dependency="redis"} 0');
    expect(text).toContain('gov_rate_limit_redis 0');
  });

  it('transição p/ degradado abre Alert e recuperação resolve', async () => {
    const opened: string[] = [];
    const resolved: string[] = [];
    const watcher = new DegradationWatcher(
      {
        upsertOpen: async (key) => {
          opened.push(key);
        },
        resolveOpen: async (prefix) => {
          resolved.push(prefix);
        },
      },
      () => new Date('2026-12-12T12:00:00Z')
    );
    await watcher.observe('redis', true);
    await watcher.observe('redis', false, 'timeout');
    await watcher.observe('redis', false, 'timeout'); // sem spam
    await watcher.observe('redis', true);
    expect(opened).toEqual(['service_degradation:redis:2026-12-12']);
    expect(resolved).toEqual(['service_degradation:redis:']);
  });
});

describe('cookie httpOnly + CSRF, Bearer mantido, /metrics admin', () => {
  it('fluxo completo', async () => {
    const passwordHash = await hashPassword('senha-do-admin-123');
    const admin: AuthUser = {
      id: 'u-admin',
      email: 'admin@exemplo.com',
      name: 'Admin',
      role: 'admin',
      isActive: true,
      passwordHash,
    };
    const analyst: AuthUser = { ...admin, id: 'u-analyst', email: 'analista@exemplo.com', role: 'analyst' };
    const { store } = makeStore([admin, analyst]);
    const app = await buildApp({ authStore: store, authSecret: SECRET, logger: false });
    try {
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: admin.email, password: 'senha-do-admin-123' },
      });
      expect(login.statusCode).toBe(200);
      const setCookie = login.headers['set-cookie'] as string[];
      const sessionCookie = setCookie.find((c) => c.startsWith('gov_session='));
      const csrfCookie = setCookie.find((c) => c.startsWith('gov_csrf='));
      expect(sessionCookie).toContain('HttpOnly');
      expect(sessionCookie).toContain('SameSite=Lax');
      expect(csrfCookie).toBeDefined();
      expect(csrfCookie).not.toContain('HttpOnly');
      const cookieHeader = setCookie.map((c) => c.split(';')[0]).join('; ');
      const csrfValue = decodeURIComponent(csrfCookie!.split(';')[0].split('=')[1]);

      // leitura por cookie funciona; headers de segurança presentes
      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: cookieHeader } });
      expect(me.statusCode).toBe(200);
      expect(me.headers['content-security-policy']).toContain("default-src 'none'");
      expect(me.headers['x-request-id']).toBeDefined();
      expect(me.headers['x-ratelimit-mode']).toBe('memory');

      // escrita por cookie sem CSRF -> 403 CSRF
      const noCsrf = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: cookieHeader },
      });
      expect(noCsrf.statusCode).toBe(403);
      expect(noCsrf.json().error).toBe('CSRF_TOKEN_INVALID');

      // CSRF errado -> 403
      const badCsrf = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: cookieHeader, 'x-csrf-token': 'forjado' },
      });
      expect(badCsrf.statusCode).toBe(403);

      // /metrics: anônimo 401, analyst 403, admin 200
      expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401);
      const analystLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: analyst.email, password: 'senha-do-admin-123' },
      });
      const analystToken = analystLogin.json().token;
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/metrics',
            headers: { authorization: `Bearer ${analystToken}` },
          })
        ).statusCode
      ).toBe(403);
      const metricsRes = await app.inject({
        method: 'GET',
        url: '/metrics',
        headers: { cookie: cookieHeader },
      });
      expect(metricsRes.statusCode).toBe(200);
      expect(metricsRes.body).toContain('gov_http_requests_total');
      expect(metricsRes.headers['content-type']).toContain('text/plain');

      // readiness real responde com dependências
      const ready = await app.inject({ method: 'GET', url: '/health/ready' });
      expect(ready.statusCode).toBe(200);
      expect(ready.json().dependencies.database.ok).toBe(true);

      // escrita por cookie com CSRF válido -> logout e limpa cookies
      const logout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: cookieHeader, 'x-csrf-token': csrfValue },
      });
      expect(logout.statusCode).toBe(200);
      const cleared = logout.headers['set-cookie'] as string[];
      expect(cleared.some((c) => c.startsWith('gov_session=;') || c.includes('Max-Age=0'))).toBe(true);

      // Bearer continua funcionando p/ API (sem CSRF)
      const relogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: admin.email, password: 'senha-do-admin-123' },
      });
      const token = relogin.json().token;
      const bearerLogout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(bearerLogout.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
