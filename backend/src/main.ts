import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { env } from './config/env';
import { prisma } from './database/prisma';
import { closeRedis, getRedis } from './lib/redis';
import { CollectionWorker } from './modules/collections/collection.worker';

let app: FastifyInstance | null = null;
let worker: CollectionWorker | null = null;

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

  await app.listen({ port: env.port, host: env.host });
  app.log.info(`API ouvindo em http://${env.host}:${env.port}`);
}

async function shutdown(signal: string) {
  app?.log.info(`${signal} recebido, encerrando...`);
  try {
    worker?.stop();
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
