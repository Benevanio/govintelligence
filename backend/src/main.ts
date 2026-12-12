import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { env } from './config/env';
import { prisma } from './database/prisma';
import { closeRedis, getRedis } from './lib/redis';
import { CollectionWorker } from './modules/collections/collection.worker';
import { ScheduleWorker } from './modules/schedules/schedule.service';
import { bootTerritorialAutoSync } from './modules/territorial/auto-sync';
import { resumePendingMappings } from './modules/mapping/mapping.service';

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
  bootTerritorialAutoSync(app.log);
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
