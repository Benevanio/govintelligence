/**
 * Mapeamento completo (botão único): orquestrador idempotente, progresso
 * por etapa persistido, falha honesta sem travar as demais etapas e
 * retomada que não repete etapa concluída. Prisma mockado em memória.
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
        db.runs.filter((r) => matches(r, where))),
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

import {
  executeMappingRun,
  getLatestMappingRun,
  retryMapping,
  setMappingDepsForTests,
  startMapping,
  MAPPING_STEPS,
  type MappingDeps,
} from '../modules/mapping/mapping.service';
import { requiredAccess } from '../modules/auth/rbac';

const okDeps = (): MappingDeps => ({
  discovery: jest.fn(async () => ({ status: 'done' as const, detail: '2 fontes identificadas' })),
  collection: jest.fn(async () => ({ status: 'done' as const, detail: '71 licitações' })),
  transparencyPortal: jest.fn(async () => ({ status: 'done' as const, detail: 'Portal: 12 registros' })),
  siconfi: jest.fn(async () => ({ status: 'done' as const, detail: 'DCA coletado' })),
  officials: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  assets: jest.fn(async () => ({ status: 'done' as const, detail: 'ok' })),
  ibgePopulation: jest.fn(async () => ({ status: 'done' as const, detail: '27.345 habitantes' })),
  healthChecks: jest.fn(async () => ({ status: 'done' as const, detail: 'PNCP no ar' })),
  correlation: jest.fn(async () => ({ status: 'done' as const, detail: '10 vínculos' })),
  coverage: jest.fn(async () => ({ status: 'done' as const, detail: 'Cobertura 45%' })),
});

const waitFor = async (predicate: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('timeout esperando condição');
};

beforeEach(() => {
  db.runs.length = 0;
  db.steps.length = 0;
  setMappingDepsForTests(okDeps());
});

afterAll(() => setMappingDepsForTests(null));

describe('mapeamento completo — um botão, progresso real', () => {
  it('inicia com as etapas em português simples e conclui todas', async () => {
    const { run, alreadyRunning } = await startMapping('mun-1', 'user-1');
    expect(alreadyRunning).toBe(false);
    expect(run.steps.map((s) => s.key)).toEqual(MAPPING_STEPS.map((s) => s.key));
    expect(run.steps[0].label).toContain('gastos declarados ao Tesouro');

    await waitFor(() => db.runs[0].status === 'completed');
    const latest = await getLatestMappingRun('mun-1');
    expect(latest?.progressPercent).toBe(100);
    expect(latest?.steps.every((s) => s.status === 'done' && s.detail)).toBe(true);
  });

  it('clique repetido devolve a mesma execução (idempotente)', async () => {
    const deps = okDeps();
    let release!: () => void;
    deps.siconfi = jest.fn(() => new Promise((resolve) => {
      release = () => resolve({ status: 'done' as const, detail: 'ok' });
    }));
    setMappingDepsForTests(deps);

    const first = await startMapping('mun-1');
    const second = await startMapping('mun-1');
    expect(second.alreadyRunning).toBe(true);
    expect(second.run.id).toBe(first.run.id);
    expect(db.runs).toHaveLength(1);

    release();
    await waitFor(() => db.runs[0].status === 'completed');
  });

  it('etapa que falha não trava as outras e o motivo fica visível', async () => {
    const deps = okDeps();
    deps.siconfi = jest.fn(async () => { throw new Error('SICONFI não respondeu'); });
    deps.discovery = jest.fn(async () => ({
      status: 'unavailable' as const,
      detail: 'Nenhuma fonte oficial identificada ainda — fonte não identificada.',
    }));
    setMappingDepsForTests(deps);

    await startMapping('mun-1');
    await waitFor(() => db.runs[0].status === 'completed_with_warnings');
    const latest = await getLatestMappingRun('mun-1');
    const byKey = Object.fromEntries(latest!.steps.map((s) => [s.key, s]));
    expect(byKey.siconfi.status).toBe('failed');
    expect(byKey.siconfi.detail).toContain('SICONFI não respondeu');
    expect(byKey.discovery.status).toBe('unavailable');
    expect(byKey.coverage.status).toBe('done');
  });

  it('retomar só reexecuta etapas falhadas/indisponíveis', async () => {
    const deps = okDeps();
    deps.collection = jest.fn(async () => { throw new Error('portal fora do ar'); });
    setMappingDepsForTests(deps);
    const { run } = await startMapping('mun-1');
    await waitFor(() => db.runs[0].status === 'completed_with_warnings');

    const deps2 = okDeps();
    setMappingDepsForTests(deps2);
    // Cooldown público já passou: retomar volta a ser permitido.
    db.runs[0].finishedAt = new Date(Date.now() - 2 * 60 * 60_000);
    await retryMapping(run.id);
    await waitFor(() => db.runs[0].status === 'completed');

    expect(deps2.collection).toHaveBeenCalledTimes(1);
    expect(deps2.discovery).not.toHaveBeenCalled();
    expect(deps2.coverage).not.toHaveBeenCalled();
  });

  it('município inexistente não cria execução', async () => {
    await expect(startMapping('nao-existe')).rejects.toThrow('Município não encontrado');
    expect(db.runs).toHaveLength(0);
  });

  it('executeMappingRun direto persiste cada transição', async () => {
    const deps = okDeps();
    setMappingDepsForTests(deps);
    const { run } = await startMapping('mun-1');
    await waitFor(() => db.runs[0].status === 'completed');
    // Rodar de novo não repete etapas concluídas.
    await executeMappingRun(run.id, deps);
    expect(deps.discovery).toHaveBeenCalledTimes(1);
  });
});

describe('RBAC do mapeamento', () => {
  it('mapear é público, sem login; operação/admin seguem protegidos', () => {
    expect(requiredAccess('GET', '/api/mapping/municipalities/x/latest')).toBe('public');
    expect(requiredAccess('GET', '/api/mapping/runs/x')).toBe('public');
    expect(requiredAccess('POST', '/api/mapping/municipalities/x/start')).toBe('public');
    expect(requiredAccess('POST', '/api/mapping/runs/x/retry')).toBe('public');
    expect(requiredAccess('PUT', '/api/settings')).toEqual(['admin']);
    expect(requiredAccess('POST', '/api/schedules')).toEqual(['admin']);
    expect(requiredAccess('DELETE', '/api/municipalities/x')).toEqual(['admin']);
    expect(requiredAccess('POST', '/api/imports')).toEqual(['admin', 'analyst']);
  });
});
