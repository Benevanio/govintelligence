import { env } from '../../config/env';
import { tdb } from './db';
import {
  syncTerritorialBase,
  syncTerritorialUf,
  TERRITORIAL_SOURCE,
  type SyncResult,
} from './ibge-territorial';

/**
 * Carga automática de municípios (UX: selecionar a UF basta).
 *
 * O usuário final nunca cadastra município nem dispara sincronização:
 * - na primeira subida com a base vazia, o boot sincroniza o IBGE;
 * - ao listar municípios de uma UF ainda não carregada, a leitura pública
 *   busca aquela UF no IBGE na hora, persiste e responde com os dados;
 * - um agendamento `territorial_sync` mantém a base atualizada depois.
 *
 * Proteções do disparo por leitura pública: UF validada contra as 27,
 * deduplicação de sincronizações simultâneas (uma por UF/base), cooldown
 * após falha (IBGE fora do ar não vira martelada de requisições) e
 * resultado declarado — falha vira status 'unavailable', nunca dado
 * inventado nem erro 500 numa tela de consulta.
 */

export const BRAZIL_UFS = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS',
  'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC',
  'SP', 'SE', 'TO',
] as const;

export function isValidUf(value: string | undefined | null): value is string {
  return !!value && (BRAZIL_UFS as readonly string[]).includes(value.toUpperCase());
}

export type AutoSyncStatus = 'already_loaded' | 'synced' | 'unavailable' | 'disabled';

export interface AutoSyncResult {
  status: AutoSyncStatus;
  uf?: string;
  municipalities: number;
  source: string;
  /** Motivo declarado quando status='unavailable'. */
  reason?: string;
}

export interface AutoSyncDeps {
  countIbgeMunicipalities(uf?: string): Promise<number>;
  countStates(): Promise<number>;
  syncBase(): Promise<SyncResult>;
  syncUf(uf: string): Promise<SyncResult>;
  now(): number;
}

export const defaultAutoSyncDeps: AutoSyncDeps = {
  async countIbgeMunicipalities(uf?: string): Promise<number> {
    return tdb.municipality.count({
      where: {
        territorialSource: TERRITORIAL_SOURCE,
        ...(uf ? { state: uf.toUpperCase() } : {}),
      },
    });
  },
  async countStates(): Promise<number> {
    return tdb.state.count();
  },
  syncBase: () => syncTerritorialBase(),
  syncUf: (uf: string) => syncTerritorialUf(uf),
  now: () => Date.now(),
};

const FAILURE_COOLDOWN_MS = 5 * 60_000;
const inFlight = new Map<string, Promise<AutoSyncResult>>();
const lastFailureAt = new Map<string, number>();

/** Só para testes: limpa deduplicação/cooldown entre casos. */
export function resetAutoSyncState(): void {
  inFlight.clear();
  lastFailureAt.clear();
}

async function runOnce(
  key: string,
  uf: string | undefined,
  deps: AutoSyncDeps,
  sync: () => Promise<SyncResult>
): Promise<AutoSyncResult> {
  const pending = inFlight.get(key);
  if (pending) return pending;

  const failedAt = lastFailureAt.get(key);
  if (failedAt !== undefined && deps.now() - failedAt < FAILURE_COOLDOWN_MS) {
    return {
      status: 'unavailable',
      uf,
      municipalities: await deps.countIbgeMunicipalities(uf).catch(() => 0),
      source: TERRITORIAL_SOURCE,
      reason:
        'Fonte identificada, mas atualmente indisponível (IBGE). Nova tentativa automática em alguns minutos.',
    };
  }

  const promise = (async (): Promise<AutoSyncResult> => {
    try {
      await sync();
      lastFailureAt.delete(key);
      return {
        status: 'synced',
        uf,
        municipalities: await deps.countIbgeMunicipalities(uf),
        source: TERRITORIAL_SOURCE,
      };
    } catch (err) {
      lastFailureAt.set(key, deps.now());
      return {
        status: 'unavailable',
        uf,
        municipalities: await deps.countIbgeMunicipalities(uf).catch(() => 0),
        source: TERRITORIAL_SOURCE,
        reason:
          'Fonte identificada, mas atualmente indisponível (IBGE): ' +
          (err instanceof Error ? err.message : 'falha na sincronização'),
      };
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
}

/**
 * Garante os municípios da UF no banco. Já carregados do IBGE → responde
 * na hora; UF vazia → busca no IBGE, persiste e só então responde.
 */
export async function ensureMunicipalitiesForUf(
  uf: string,
  deps: AutoSyncDeps = defaultAutoSyncDeps
): Promise<AutoSyncResult> {
  const normalized = uf.toUpperCase();
  if (!isValidUf(normalized)) {
    return {
      status: 'unavailable',
      uf: normalized,
      municipalities: 0,
      source: TERRITORIAL_SOURCE,
      reason: `UF inválida: ${uf}.`,
    };
  }
  if (!env.territorial.autoSync) {
    return {
      status: 'disabled',
      uf: normalized,
      municipalities: await deps.countIbgeMunicipalities(normalized).catch(() => 0),
      source: TERRITORIAL_SOURCE,
      reason: 'Sincronização automática desligada (TERRITORIAL_AUTO_SYNC=false).',
    };
  }
  const loaded = await deps.countIbgeMunicipalities(normalized).catch(() => 0);
  if (loaded > 0) {
    return { status: 'already_loaded', uf: normalized, municipalities: loaded, source: TERRITORIAL_SOURCE };
  }
  return runOnce(`uf:${normalized}`, normalized, deps, () => deps.syncUf(normalized));
}

/** Garante a base territorial completa (regiões, UFs, municípios). */
export async function ensureTerritorialBase(
  deps: AutoSyncDeps = defaultAutoSyncDeps
): Promise<AutoSyncResult> {
  if (!env.territorial.autoSync) {
    return {
      status: 'disabled',
      municipalities: await deps.countIbgeMunicipalities().catch(() => 0),
      source: TERRITORIAL_SOURCE,
      reason: 'Sincronização automática desligada (TERRITORIAL_AUTO_SYNC=false).',
    };
  }
  const [states, municipalities] = await Promise.all([
    deps.countStates().catch(() => 0),
    deps.countIbgeMunicipalities().catch(() => 0),
  ]);
  if (states >= BRAZIL_UFS.length && municipalities > 0) {
    return { status: 'already_loaded', municipalities, source: TERRITORIAL_SOURCE };
  }
  return runOnce('base', undefined, deps, () => deps.syncBase());
}

/**
 * Agendamento recorrente da base territorial: criado uma única vez no boot
 * se ainda não existir, para a base não depender de ação manual depois.
 */
export async function ensureTerritorialSchedule(
  intervalMinutes: number = env.territorial.syncIntervalMinutes
): Promise<boolean> {
  const existing = await tdb.collectionSchedule.findFirst({
    where: { kind: 'territorial_sync' },
  });
  if (existing) return false;
  await tdb.collectionSchedule.create({
    data: {
      kind: 'territorial_sync',
      intervalMinutes,
      enabled: true,
      nextRunAt: new Date(Date.now() + intervalMinutes * 60_000),
    },
  });
  return true;
}

interface BootLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Primeira subida: base vazia sincroniza sozinha em segundo plano (não
 * bloqueia a API de subir; as telas também disparam a carga por UF).
 * Falha de rede/IBGE é logada e declarada nas telas — nunca derruba o boot.
 */
export function bootTerritorialAutoSync(
  log: BootLogger,
  deps: AutoSyncDeps = defaultAutoSyncDeps
): void {
  if (!env.territorial.autoSync) {
    log.info({}, 'Sincronização territorial automática desligada (TERRITORIAL_AUTO_SYNC=false)');
    return;
  }
  void (async () => {
    try {
      const created = await ensureTerritorialSchedule();
      if (created) log.info({}, 'Agendamento de sincronização territorial criado');
    } catch (err) {
      log.warn({ err }, 'Não foi possível garantir o agendamento territorial');
    }
    const result = await ensureTerritorialBase(deps);
    if (result.status === 'synced') {
      log.info(
        { municipalities: result.municipalities },
        'Base territorial IBGE sincronizada automaticamente'
      );
    } else if (result.status === 'unavailable') {
      log.warn({ reason: result.reason }, 'Base territorial ainda não sincronizada');
    }
  })();
}
