/**
 * Municípios automáticos: selecionar a UF carrega do IBGE sem cadastro
 * manual; boot com base vazia sincroniza e agenda. Fixture IBGE real
 * (Porto da Folha/SE, coletada em 2026-12-12), rotulada como fixture.
 */
jest.mock('../database/prisma', () => ({
  prisma: {
    municipality: {
      findMany: jest.fn(async () => []),
      createMany: jest.fn(async () => ({ count: 1 })),
      update: jest.fn(async () => ({})),
      count: jest.fn(async () => 0),
    },
    region: { upsert: jest.fn(async () => ({ id: 'reg-ne' })), count: jest.fn(async () => 0) },
    state: { upsert: jest.fn(async () => ({ id: 'state-se' })), count: jest.fn(async () => 0) },
    changeEvent: { createMany: jest.fn(async () => ({ count: 0 })) },
    territorialEvent: { create: jest.fn(async () => ({})) },
    collectionSchedule: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'sched-1' })),
    },
  },
}));

import { prisma } from '../database/prisma';
import {
  bootTerritorialAutoSync,
  ensureMunicipalitiesForUf,
  ensureTerritorialBase,
  ensureTerritorialSchedule,
  isValidUf,
  resetAutoSyncState,
  type AutoSyncDeps,
} from '../modules/territorial/auto-sync';
import { syncTerritorialUf } from '../modules/territorial/ibge-territorial';
import type { SyncResult } from '../modules/territorial/ibge-territorial';

const syncResult: SyncResult = {
  regions: 5,
  states: 27,
  municipalitiesFromSource: 75,
  created: 75,
  updated: 0,
  changes: 0,
  missingFromSource: 0,
  source: 'IBGE Localidades',
  coordinatesNote: 'fixture',
};

function makeDeps(overrides: Partial<AutoSyncDeps> = {}): AutoSyncDeps & {
  syncUf: jest.Mock;
  syncBase: jest.Mock;
} {
  let loaded = 0;
  const deps = {
    countIbgeMunicipalities: jest.fn(async () => loaded),
    countStates: jest.fn(async () => 0),
    syncBase: jest.fn(async () => {
      loaded = 5571;
      return { ...syncResult, municipalitiesFromSource: 5571 };
    }),
    syncUf: jest.fn(async () => {
      loaded = 75;
      return syncResult;
    }),
    now: jest.fn(() => 1_000_000),
    ...overrides,
  };
  return deps as AutoSyncDeps & { syncUf: jest.Mock; syncBase: jest.Mock };
}

beforeEach(() => {
  resetAutoSyncState();
  jest.clearAllMocks();
});

describe('ensureMunicipalitiesForUf — selecionar a UF basta', () => {
  it('UF sem base: busca no IBGE, persiste (sync) e devolve os municípios', async () => {
    const deps = makeDeps();
    const result = await ensureMunicipalitiesForUf('SE', deps);
    expect(deps.syncUf).toHaveBeenCalledTimes(1);
    expect(deps.syncUf).toHaveBeenCalledWith('SE');
    expect(result).toMatchObject({ status: 'synced', uf: 'SE', municipalities: 75 });
  });

  it('UF já carregada: não sincroniza de novo', async () => {
    const deps = makeDeps({ countIbgeMunicipalities: jest.fn(async () => 75) });
    const result = await ensureMunicipalitiesForUf('se', deps);
    expect(deps.syncUf).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'already_loaded', municipalities: 75 });
  });

  it('chamadas simultâneas da mesma UF deduplicam numa sincronização só', async () => {
    const deps = makeDeps();
    const [a, b] = await Promise.all([
      ensureMunicipalitiesForUf('SE', deps),
      ensureMunicipalitiesForUf('SE', deps),
    ]);
    expect(deps.syncUf).toHaveBeenCalledTimes(1);
    expect(a.status).toBe('synced');
    expect(b.status).toBe('synced');
  });

  it('IBGE fora do ar: declara indisponível e entra em cooldown (sem martelar)', async () => {
    const deps = makeDeps({
      syncUf: jest.fn(async () => {
        throw new Error('timeout');
      }),
    });
    const first = await ensureMunicipalitiesForUf('SE', deps);
    expect(first.status).toBe('unavailable');
    expect(first.reason).toContain('indisponível');
    const second = await ensureMunicipalitiesForUf('SE', deps);
    expect(second.status).toBe('unavailable');
    expect(deps.syncUf).toHaveBeenCalledTimes(1);
  });

  it('UF inválida não dispara sincronização', async () => {
    const deps = makeDeps();
    const result = await ensureMunicipalitiesForUf('XX', deps);
    expect(result.status).toBe('unavailable');
    expect(deps.syncUf).not.toHaveBeenCalled();
    expect(isValidUf('SE')).toBe(true);
    expect(isValidUf('XX')).toBe(false);
  });
});

describe('ensureTerritorialBase / boot — primeira subida', () => {
  it('base vazia sincroniza a base inteira', async () => {
    const deps = makeDeps();
    const result = await ensureTerritorialBase(deps);
    expect(deps.syncBase).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: 'synced', municipalities: 5571 });
  });

  it('base completa não sincroniza de novo', async () => {
    const deps = makeDeps({
      countStates: jest.fn(async () => 27),
      countIbgeMunicipalities: jest.fn(async () => 5571),
    });
    const result = await ensureTerritorialBase(deps);
    expect(deps.syncBase).not.toHaveBeenCalled();
    expect(result.status).toBe('already_loaded');
  });

  it('boot com base vazia agenda o sync recorrente e sincroniza', async () => {
    const deps = makeDeps();
    const log = { info: jest.fn(), warn: jest.fn() };
    bootTerritorialAutoSync(log, deps);
    // boot é assíncrono em segundo plano; espera as microtasks/fila
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(prisma.collectionSchedule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: 'territorial_sync', enabled: true }),
      })
    );
    expect(deps.syncBase).toHaveBeenCalledTimes(1);
  });

  it('agendamento existente não é duplicado', async () => {
    (prisma.collectionSchedule.findFirst as jest.Mock).mockResolvedValueOnce({ id: 'sched-0' });
    await expect(ensureTerritorialSchedule()).resolves.toBe(false);
    expect(prisma.collectionSchedule.create).not.toHaveBeenCalled();
  });
});

describe('syncTerritorialUf — fonte oficial por UF', () => {
  it('busca /estados/SE/municipios e persiste só municípios da UF', async () => {
    const urls: string[] = [];
    const portoDaFolha = {
      id: 2805604,
      nome: 'Porto da Folha',
      microrregiao: {
        id: 28001,
        nome: 'Sergipana do Sertão do São Francisco',
        mesorregiao: {
          id: 2801,
          nome: 'Sertão Sergipano',
          UF: { id: 28, sigla: 'SE', nome: 'Sergipe', regiao: { id: 2, sigla: 'NE', nome: 'Nordeste' } },
        },
      },
      'regiao-imediata': {
        id: 280006,
        nome: 'Nossa Senhora da Glória',
        'regiao-intermediaria': {
          id: 2802,
          nome: 'Itabaiana',
          UF: { id: 28, sigla: 'SE', nome: 'Sergipe', regiao: { id: 2, sigla: 'NE', nome: 'Nordeste' } },
        },
      },
    };
    const fetcher = async ({ url }: { url: string }) => {
      urls.push(url);
      if (url.endsWith('/regioes')) return [{ id: 2, sigla: 'NE', nome: 'Nordeste' }];
      if (url.endsWith('/estados')) {
        return [{ id: 28, sigla: 'SE', nome: 'Sergipe', regiao: { id: 2, sigla: 'NE', nome: 'Nordeste' } }];
      }
      return [portoDaFolha];
    };
    const result = await syncTerritorialUf('SE', fetcher);
    expect(urls).toContain(
      'https://servicodados.ibge.gov.br/api/v1/localidades/estados/SE/municipios'
    );
    expect(result.municipalitiesFromSource).toBe(1);
    expect(prisma.municipality.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [
          expect.objectContaining({
            ibgeCode: '2805604',
            city: 'Porto da Folha',
            state: 'SE',
            territorialSource: 'IBGE Localidades',
          }),
        ],
      })
    );
  });
});
