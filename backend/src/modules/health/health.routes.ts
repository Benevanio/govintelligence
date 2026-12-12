import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import { metrics } from '../../lib/metrics';
import { redisPing } from '../../lib/redis';
import { degradationWatcher } from './degradation';

const startedAt = Date.now();

const CACHE_TTL_MS = 2_000;
let cached: { at: number; body: unknown; healthy: boolean } | null = null;

export async function checkDatabase(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
  const start = performance.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function dependencies() {
  const [database, redis] = await Promise.all([checkDatabase(), redisPing()]);
  const redisState = env.redisEnabled
    ? { ...redis, required: true }
    : { ok: true, disabled: true, required: false };
  // Transições geram/resolvem Alert de degradação (deduplicado).
  void degradationWatcher.observe('database', database.ok, database.error);
  if (env.redisEnabled) void degradationWatcher.observe('redis', redis.ok, redis.error);
  return { database, redis: redisState };
}

export async function healthRoutes(app: FastifyInstance) {
  // Liveness: processo vivo, sem tocar dependências.
  app.get('/health/live', async () => ({
    status: 'ok',
    uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
  }));

  // Readiness real (Fase 6): banco sempre; Redis quando habilitado.
  // 503 tira a instância do balanceador em vez de fingir prontidão.
  app.get('/health/ready', async (_req, reply) => {
    const deps = await dependencies();
    const ready = deps.database.ok && deps.redis.ok;
    return reply.status(ready ? 200 : 503).send({
      status: ready ? 'ok' : 'unavailable',
      dependencies: deps,
    });
  });

  app.get('/health', async (_req, reply) => {
    const now = Date.now();
    if (cached && now - cached.at < CACHE_TTL_MS) {
      return reply.status(cached.healthy ? 200 : 503).send(cached.body);
    }
    const deps = await dependencies();
    const healthy = deps.database.ok;
    const degraded = !deps.database.ok || !deps.redis.ok;
    const body = {
      status: healthy ? (degraded ? 'degraded' : 'ok') : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((now - startedAt) / 1000),
      version: process.env.npm_package_version ?? '1.0.0',
      dependencies: deps,
    };
    cached = { at: now, body, healthy };
    return reply.status(healthy ? 200 : 503).send(body);
  });

  // Prometheus (Fase 6): protegido por RBAC — só admin (ver rbac.ts).
  app.get('/metrics', async (req, reply) => {
    const deps = await dependencies();
    const body = metrics.render({
      databaseUp: deps.database.ok,
      redisUp: env.redisEnabled ? deps.redis.ok : null,
      rateLimitMode: req.rateLimitMode ?? 'memory',
    });
    return reply
      .header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(body);
  });
}
