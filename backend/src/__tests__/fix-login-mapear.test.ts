/**
 * Mapeamento público, sem login (Seção 19): visitante dispara e retoma;
 * anti-abuso é idempotência + cooldown por município + rate limit por IP
 * + fila limitada. Operação/admin continuam protegidos. Prisma mockado.
 */
interface Row { [key: string]: unknown }

const db: { runs: Row[]; steps: Row[] } = { runs: [], steps: [] };
let seq = 0;
const nextId = () => `id-${++seq}`;

function matches(row: Row, where: Record<string, unknown> = {}): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && 'in' in (value as Row)) {
      return ((value as Row).in as unknown[]).includes(row[key]);
    }
    return row[key] === value;
  });
}

jest.mock('../database/prisma', () => ({
  prisma: {
    $queryRaw: jest.fn(async () => [{ '?column?': 1 }]),
    $disconnect: jest.fn(async () => undefined),
    municipality: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === 'mun-1'
          ? { id: 'mun-1', city: 'Porto da Folha', state: 'SE', ibgeCode: '2805604', cnpj: '13.131.982/0001-00' }
          : null),
    },
    mappingRun: {
      findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        db.runs.filter((r) => matches(r, where)).sort((a, b) => Number(b.seq) - Number(a.seq))[0] ?? null),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        db.runs.find((r) => r.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        db.runs.filter((r) => matches(r, where)).sort((a, b) => Number(a.seq) - Number(b.seq))),
      create: jest.fn(async ({ data }: { data: Row }) => {
        const row = { id: nextId(), seq, createdAt: new Date(), startedAt: null, finishedAt: null, ...data };
        db.runs.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        const row = db.runs.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
    },
    mappingStep: {
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
        db.steps.filter((s) => matches(s, where)).sort((a, b) => Number(a.position) - Number(b.position))),
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        for (const item of data) db.steps.push({ id: nextId(), detail: null, result: null, startedAt: null, finishedAt: null, ...item });
        return { count: data.length };
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        const row = db.steps.find((s) => s.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Row }) => {
        const rows = db.steps.filter((s) => matches(s, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      }),
    },
  },
}));

import { buildApp } from '../app';
import {
  MAPPING_STEPS,
  getMappingRun,
  resumePendingMappings,
  setMappingDepsForTests,
  startMapping,
  type MappingDeps,
} from '../modules/mapping/mapping.service';
import { hashIp, isPublicMappingTrigger } from '../modules/auth/auth.plugin';
import type { AuditEntry, AuthStore } from '../modules/auth/auth.types';

const SECRET = 'test-secret-with-at-least-32-characters!!';

const okDeps = (): MappingDeps => ({
  discovery: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  collection: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  transparencyPortal: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  siconfi: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  officials: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  assets: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  ibgePopulation: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  healthChecks: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  correlation: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  coverage: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
});

const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timeout esperando condição');
};

function makeStore() {
  const audits: AuditEntry[] = [];
  const store: AuthStore = {
    findUserByEmail: async () => null,
    findUserById: async () => null,
    createSession: async () => undefined,
    findSession: async () => null,
    revokeSession: async () => undefined,
    recordAudit: async (entry) => { audits.push(entry); },
  };
  return { store, audits };
}

beforeEach(() => {
  db.runs.length = 0;
  db.steps.length = 0;
  setMappingDepsForTests(okDeps());
});

afterAll(() => setMappingDepsForTests(null));

describe('mapeamento sem login — serviço', () => {
  it('visitante (sem usuário) dispara e conclui', async () => {
    const { run, alreadyRunning, cooldown } = await startMapping('mun-1');
    expect(alreadyRunning).toBe(false);
    expect(cooldown).toBeNull();
    await waitFor(() => db.runs[0].status === 'completed');
    expect(run.municipalityId).toBe('mun-1');
    expect(db.runs[0].requestedById).toBeNull();
  });

  it('cooldown: mapeado há pouco devolve a execução recente, sem coletar de novo', async () => {
    const first = await startMapping('mun-1');
    await waitFor(() => db.runs[0].status === 'completed');

    const again = await startMapping('mun-1');
    expect(again.cooldown?.active).toBe(true);
    expect(again.cooldown?.message).toContain('já foi mapeado há');
    expect(again.cooldown?.retryAfterSeconds).toBeGreaterThan(0);
    expect(again.run.id).toBe(first.run.id);
    expect(db.runs).toHaveLength(1);

    // Operador logado fura o cooldown; visitante não.
    const forced = await startMapping('mun-1', { bypassCooldown: true, requestedById: 'op-1' });
    expect(forced.cooldown).toBeNull();
    expect(forced.run.id).not.toBe(first.run.id);
    await waitFor(() => db.runs[1].status === 'completed');
  });

  it('coleta longa de outros municípios não atrasa os gastos de quem chega depois', async () => {
    let release = () => undefined as void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const deps = okDeps();
    deps.collection = jest.fn(async () => { await blocked; return { status: 'done' as const, detail: 'ok' }; });
    setMappingDepsForTests(deps);
    const ids = ['fila-1', 'fila-2', 'fila-3'];
    db.runs.push(...ids.map((id, i) => ({ id, seq: 100 + i, municipalityId: 'mun-1', status: 'pending', createdAt: new Date() })));
    db.steps.push(...ids.flatMap((runId) => MAPPING_STEPS.map((s, position) => (
      { id: `${runId}-${s.key}`, runId, key: s.key, label: s.label, position, status: 'pending' }))));
    const status = (runId: string, key: string) => db.steps.find((s) => s.runId === runId && s.key === key)?.status;

    await resumePendingMappings();
    await waitFor(() => status('fila-3', 'officials') === 'done');
    expect(status('fila-3', 'siconfi')).toBe('done');
    expect(status('fila-3', 'collection')).toBe('pending');
    expect(deps.collection).toHaveBeenCalledTimes(2);

    release();
    await waitFor(() => ids.every((id) => db.runs.find((r) => r.id === id)?.status === 'completed'));
    expect(deps.siconfi).toHaveBeenCalledTimes(3);
  });

  it('posição na fila é declarada para execução pendente', async () => {
    db.runs.push(
      { id: 'run-a', seq: 90, municipalityId: 'mun-1', status: 'pending', createdAt: new Date() },
      { id: 'run-b', seq: 91, municipalityId: 'mun-1', status: 'pending', createdAt: new Date() }
    );
    const second = await getMappingRun('run-b');
    expect(second?.queuePosition).toBe(2);
    expect(second?.maxConcurrent).toBeGreaterThanOrEqual(1);
  });
});

describe('mapeamento sem login — HTTP', () => {
  it('visitante sem token dispara; auditoria guarda hash do IP, não o IP', async () => {
    const { store, audits } = makeStore();
    const app = await buildApp({ authStore: store, authSecret: SECRET, logger: false });
    const res = await app.inject({
      method: 'POST',
      url: '/api/mapping/municipalities/mun-1/start',
      remoteAddress: '203.0.113.7',
      headers: { 'user-agent': 'VisitanteTeste/1.0' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().steps).toHaveLength(MAPPING_STEPS.length);

    const audit = audits.find((a) => a.action === 'mapping.public_start');
    expect(audit).toBeDefined();
    expect(audit?.userId).toBeNull();
    expect(audit?.ip).toBe(`sha256:${hashIp('203.0.113.7', SECRET)}`);
    expect(audit?.ip).not.toContain('203.0.113.7');
    expect(audit?.userAgent).toBeUndefined();
    await app.close();
  });

  it('rate limit específico do disparo público bloqueia abuso por IP', async () => {
    const { store } = makeStore();
    const app = await buildApp({
      authStore: store,
      authSecret: SECRET,
      logger: false,
      rateLimit: { mappingPerIp: 2, mappingWindowMs: 60_000 },
    });
    const inject = () => app.inject({
      method: 'POST',
      url: '/api/mapping/municipalities/mun-1/start',
      remoteAddress: '198.51.100.9',
    });
    expect([200, 201]).toContain((await inject()).statusCode);
    expect([200, 201]).toContain((await inject()).statusCode);
    const blocked = await inject();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    await app.close();
  });

  it('configurações, agendamentos, exclusões e imports continuam protegidos', async () => {
    const { store } = makeStore();
    const app = await buildApp({ authStore: store, authSecret: SECRET, logger: false });
    for (const [method, url] of [
      ['PUT', '/api/settings'],
      ['POST', '/api/schedules'],
      ['DELETE', '/api/municipalities/mun-1'],
      ['POST', '/api/imports'],
      ['POST', '/api/collections'],
    ] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode).toBe(401);
    }
    await app.close();
  });

  it('isPublicMappingTrigger só reconhece start/retry', () => {
    expect(isPublicMappingTrigger('POST', '/api/mapping/municipalities/x/start')).toBe(true);
    expect(isPublicMappingTrigger('POST', '/api/mapping/runs/x/retry')).toBe(true);
    expect(isPublicMappingTrigger('DELETE', '/api/mapping/runs/x')).toBe(false);
    expect(isPublicMappingTrigger('POST', '/api/mapping/qualquer')).toBe(false);
  });
});
