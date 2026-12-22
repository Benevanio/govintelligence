import { randomUUID } from 'crypto';
import { prisma } from '../../database/prisma';
import { runApiHealthCheck } from '../catalog/api-health.service';
import { collectIbgeMunicipality } from '../integrations/ibge.service';
import { syncSanctions } from '../intelligence/sanctions.service';
import { refreshStaleMappings } from '../mapping/mapping.service';
import { collectLatestRreo, collectSiconfiReport, FiscalReportType } from '../integrations/siconfi.service';
import { generateReport } from '../analysis/analysis.service';
import { syncTerritorialBase } from '../territorial/ibge-territorial';
import { enqueueDiscovery, processDiscoveryQueue } from '../territorial/discovery';

/**
 * Agendamento por fonte com claim anti-duplicação.
 *
 * Vencimento: enabled && nextRunAt <= agora. Claim atômico via updateMany
 * condicionado a claim livre ou expirado (stale) — duas réplicas disputando
 * o mesmo agendamento: só uma ganha. Ao terminar (sucesso ou erro),
 * lastRunAt/nextRunAt avançam e o claim é liberado; erro fica registrado
 * em lastError, nunca escondido.
 */

export type ScheduleKind = 'collection' | 'health_check' | 'siconfi' | 'ibge' | 'report' | 'territorial_sync' | 'discovery' | 'mapping_refresh' | 'sanctions_sync';
export const SCHEDULE_KINDS: ScheduleKind[] = ['collection', 'health_check', 'siconfi', 'ibge', 'report', 'territorial_sync', 'discovery', 'mapping_refresh', 'sanctions_sync'];
export const CLAIM_STALE_MS = 30 * 60 * 1000;

export function nextRunAfter(from: Date, intervalMinutes: number): Date {
  if (!Number.isFinite(intervalMinutes) || intervalMinutes < 1) {
    throw new Error('intervalMinutes deve ser >= 1.');
  }
  return new Date(from.getTime() + intervalMinutes * 60 * 1000);
}

export function isDue(
  schedule: { enabled: boolean; nextRunAt: Date; claimedAt?: Date | null },
  now: Date
): boolean {
  if (!schedule.enabled || schedule.nextRunAt.getTime() > now.getTime()) return false;
  if (schedule.claimedAt && now.getTime() - schedule.claimedAt.getTime() < CLAIM_STALE_MS) {
    return false; // outra réplica está executando
  }
  return true;
}

export interface ScheduleExecutor {
  (schedule: Record<string, unknown>): Promise<string>;
}

export const defaultExecutor: ScheduleExecutor = async (schedule) => {
  const kind = schedule.kind as ScheduleKind;
  const params = (schedule.params ?? {}) as Record<string, unknown>;

  if (kind === 'health_check') {
    if (!schedule.apiCatalogEntryId) throw new Error('health_check exige apiCatalogEntryId.');
    const outcome = await runApiHealthCheck(schedule.apiCatalogEntryId as string);
    return outcome.skipped ? 'skipped:circuit_open' : outcome.ok ? 'success' : 'error';
  }

  if (kind === 'report') {
    const report = await generateReport({
      kind: params.kind === 'weekly' ? 'weekly' : 'daily',
      municipalityId: (schedule.municipalityId as string) ?? undefined,
      generatedBy: 'schedule',
    });
    return `report:${report.id}`;
  }

  if (kind === 'territorial_sync') {
    const result = await syncTerritorialBase();
    return `territorial:${result.municipalitiesFromSource}`;
  }

  if (kind === 'mapping_refresh') return `refresh:${await refreshStaleMappings()}`;

  if (kind === 'sanctions_sync') {
    const counts = await syncSanctions();
    return `sanctions:${counts.CEIS}/${counts.CNEP}`;
  }

  if (kind === 'discovery') {
    if (schedule.municipalityId) await enqueueDiscovery(schedule.municipalityId as string);
    const run = await processDiscoveryQueue({
      concurrency: typeof params.concurrency === 'number' ? params.concurrency : 3,
    });
    return `discovery:${run.processed}/${run.failed}`;
  }

  if (!schedule.municipalityId) throw new Error(`${kind} exige municipalityId.`);
  const municipality = await prisma.municipality.findUnique({
    where: { id: schedule.municipalityId as string },
  });
  if (!municipality) throw new Error('Município do agendamento não encontrado.');

  if (kind === 'collection') {
    const now = new Date();
    const collection = await prisma.collection.create({
      data: {
        municipalityId: municipality.id,
        year: typeof params.year === 'number' ? params.year : now.getUTCFullYear(),
        months: Array.isArray(params.months) ? (params.months as number[]) : [now.getUTCMonth() + 1],
        status: 'pending',
        progress: 0,
      },
    });
    return `collection:${collection.id}`;
  }

  if (!municipality.ibgeCode) throw new Error(`${kind} exige ibgeCode do município.`);

  if (kind === 'ibge') {
    await collectIbgeMunicipality({ municipalityId: municipality.id, ibgeCode: municipality.ibgeCode });
    return 'success';
  }

  if (kind === 'siconfi') {
    const now = new Date();
    if ((params.type ?? 'RREO') === 'RREO' && typeof params.period !== 'number') {
      const latest = await collectLatestRreo({
        municipalityId: municipality.id,
        ibgeCode: municipality.ibgeCode,
        year: typeof params.year === 'number' ? params.year : now.getUTCFullYear(),
        fromPeriod: 6,
      });
      return latest ? 'success' : 'skipped:not_published';
    }
    await collectSiconfiReport({
      municipalityId: municipality.id,
      ibgeCode: municipality.ibgeCode,
      type: (params.type as FiscalReportType) ?? 'RREO',
      year: typeof params.year === 'number' ? params.year : now.getUTCFullYear(),
      period: typeof params.period === 'number' ? params.period : undefined,
      power: typeof params.power === 'string' ? params.power : undefined,
    });
    return 'success';
  }

  throw new Error(`Tipo de agendamento desconhecido: ${kind}`);
};

/** Executa os agendamentos vencidos. Retorna quantos rodaram. */
export async function runDueSchedules(
  now: Date = new Date(),
  executor: ScheduleExecutor = defaultExecutor
): Promise<number> {
  const candidates = await prisma.collectionSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: 'asc' },
    take: 50,
  });

  let executed = 0;
  for (const schedule of candidates) {
    if (!isDue(schedule, now)) continue;
    const claimToken = randomUUID();
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
    const claimed = await prisma.collectionSchedule.updateMany({
      where: {
        id: schedule.id,
        enabled: true,
        nextRunAt: { lte: now },
        OR: [{ claimedAt: null }, { claimedAt: { lt: staleBefore } }],
      },
      data: { claimToken, claimedAt: now },
    });
    if (claimed.count === 0) continue; // outra réplica ganhou o claim

    executed++;
    try {
      const status = await executor(schedule as unknown as Record<string, unknown>);
      await prisma.collectionSchedule.update({
        where: { id: schedule.id },
        data: {
          lastRunAt: now,
          nextRunAt: nextRunAfter(now, schedule.intervalMinutes),
          lastStatus: status.startsWith('skipped') ? 'skipped' : status === 'error' ? 'error' : 'success',
          lastError: null,
          claimToken: null,
          claimedAt: null,
        },
      });
    } catch (err) {
      await prisma.collectionSchedule.update({
        where: { id: schedule.id },
        data: {
          lastRunAt: now,
          nextRunAt: nextRunAfter(now, schedule.intervalMinutes),
          lastStatus: 'error',
          lastError: err instanceof Error ? err.message : String(err),
          claimToken: null,
          claimedAt: null,
        },
      });
    }
  }
  return executed;
}

export class ScheduleWorker {
  private intervalId?: NodeJS.Timeout;
  private running = false;

  start(pollMs = 60_000) {
    this.intervalId = setInterval(() => void this.tick(), pollMs);
    console.log(`[SCHEDULE_WORKER] iniciado pollMs=${pollMs}`);
    void this.tick();
  }

  stop() {
    if (this.intervalId) clearInterval(this.intervalId);
    console.log('[SCHEDULE_WORKER] parado');
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await runDueSchedules();
    } catch (err) {
      console.error('[SCHEDULE_WORKER_ERROR]', err);
    } finally {
      this.running = false;
    }
  }
}
