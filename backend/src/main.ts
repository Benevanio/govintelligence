import type { FastifyInstance } from 'fastify';
import { ensureSanctionsSchedule } from './modules/intelligence/sanctions.service';
import { buildApp } from './app';
import { env } from './config/env';
import { prisma } from './database/prisma';
import { closeRedis, getRedis } from './lib/redis';
import { CollectionWorker } from './modules/collections/collection.worker';
import { ScheduleWorker } from './modules/schedules/schedule.service';
import { bootTerritorialAutoSync } from './modules/territorial/auto-sync';
import { ensureRefreshSchedule, resumePendingMappings } from './modules/mapping/mapping.service';
import { ensureCatalogSeeded } from './modules/catalog/catalog.seed-data';
import { seedOsintQueries } from './modules/intelligence/osint.seed-data';

let app: FastifyInstance | null = null;
let worker: CollectionWorker | null = null;
let scheduleWorker: ScheduleWorker | null = null;

async function bootstrap() {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL não definida. Dentro do Docker use o host "db", não "localhost".');
  }

  app = await buildApp();

  getRedis();

  if (env.collection.workerEnabled) {
    worker = new CollectionWorker();
    worker.start();
  } else {
    app.log.info('Collection worker desabilitado (COLLECTION_WORKER_ENABLED=false)');
  }

  scheduleWorker = new ScheduleWorker();
  scheduleWorker.start();

  await app.listen({ port: env.port, host: env.host });
  app.log.info(`API ouvindo em http://${env.host}:${env.port}`);

  // Municípios do IBGE entram sozinhos: base vazia sincroniza em segundo
  // plano na primeira subida e fica agendada; selecionar uma UF também
  // carrega aquela UF na hora (ver territorial/auto-sync.ts).
  // Catálogo de fontes (PNCP, SICONFI, IBGE...) e consultas OSINT entram
  // sozinhos, idempotentes — sem depender de RUN_SEED manual.
  void ensureCatalogSeeded()
    .then((r) => app?.log.info(r, 'Catálogo de APIs garantido no boot'))
    .catch((err) => app?.log.warn({ err }, 'Falha ao semear catálogo no boot'));
  void seedOsintQueries().catch((err) =>
    app?.log.warn({ err }, 'Falha ao semear consultas OSINT no boot'));
  bootTerritorialAutoSync(app.log);
  void ensureRefreshSchedule().catch((err) =>
    app?.log.warn({ err }, 'Falha ao garantir a atualização periódica'));
  void ensureSanctionsSchedule().catch((err) =>
    app?.log.warn({ err }, 'Falha ao garantir a busca diária de sanções'));
  // Mapeamentos interrompidos por restart voltam à fila sozinhos.
  void resumePendingMappings().catch((err) => app?.log.warn({ err }, 'Falha ao retomar mapeamentos pendentes'));
}

async function shutdown(signal: string) {
  app?.log.info(`${signal} recebido, encerrando...`);
  try {
    worker?.stop();
    scheduleWorker?.stop();
    await app?.close();
    await prisma.$disconnect();
    await closeRedis();
    process.exit(0);
  } catch (err) {
    app?.log.error({ err }, 'Falha no shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

bootstrap().catch((err) => {
  console.error('[BOOTSTRAP_ERROR]', err);
  process.exit(1);
});
