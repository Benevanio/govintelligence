import { randomBytes, randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import { corsOrigins, env, resolveAuthSecret } from './config/env';
import { PortalError } from './lib/portal/portal-error';
import { redactForPublic } from './lib/privacy';
import { authPlugin, type AuthPluginOptions } from './modules/auth/auth.plugin';
import { authRoutes } from './modules/auth/auth.routes';
import { prismaAuthStore } from './modules/auth/auth.store';
import type { AuthStore } from './modules/auth/auth.types';
import { municipalitiesRoutes } from './modules/municipalities/municipalities.routes';
import { procurementsRoutes } from './modules/procurements/procurements.routes';
import { contractsRoutes } from './modules/contracts/contracts.routes';
import { suppliersRoutes } from './modules/suppliers/suppliers.routes';
import { paymentsRoutes } from './modules/payments/payments.routes';
import { findingsRoutes } from './modules/findings/findings.routes';
import { analyticsRoutes } from './modules/analytics/analytics.routes';
import { collectionsRoutes } from './modules/collections/collections.routes';
import { importsRoutes } from './modules/imports/imports.routes';
import { exportsRoutes } from './modules/exports/exports.routes';
import { logsRoutes } from './modules/logs/logs.routes';
import { healthRoutes } from './modules/health/health.routes';
import { diagnosticsRoutes } from './modules/diagnostics/diagnostics.routes';
import { catalogRoutes } from './modules/catalog/catalog.routes';
import { integrationsRoutes } from './modules/integrations/integrations.routes';
import { schedulesRoutes } from './modules/schedules/schedules.routes';
import { intelligenceRoutes, searchRoutes } from './modules/intelligence/intelligence.routes';
import { analysisRoutes } from './modules/analysis/analysis.routes';
import { dashboardRoutes } from './modules/dashboard/dashboard.routes';
import { settingsRoutes } from './modules/settings/settings.routes';
import { territorialRoutes } from './modules/territorial/territorial.routes';
import { citizenRoutes } from './modules/citizen/citizen.routes';
import { mappingRoutes } from './modules/mapping/mapping.routes';

export interface BuildAppOptions {
  authStore?: AuthStore;
  authSecret?: string;
  rateLimit?: Partial<AuthPluginOptions['rateLimit']>;
  logger?: boolean;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    // Logs JSON (pino) com request-id em toda linha; segredos redigidos.
    logger:
      options.logger === false
        ? false
        : {
            level: env.logLevel,
            redact: {
              paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
              censor: '[redacted]',
            },
          },
    genReqId: (req) => {
      const inbound = req.headers['x-request-id'];
      return typeof inbound === 'string' && /^[A-Za-z0-9-]{8,128}$/.test(inbound)
        ? inbound
        : randomUUID();
    },
    maxParamLength: 200,
    trustProxy: env.trustProxyHops > 0 ? (_address: string, hop: number) => hop < env.trustProxyHops : false,
  });

  const authSecret =
    options.authSecret ??
    resolveAuthSecret(env.nodeEnv, env.auth.secret, () => randomBytes(32).toString('hex'));
  if (!options.authSecret && !env.isProduction && env.auth.secret.length < 16) {
    app.log.warn('AUTH_SECRET não configurado: usando segredo efêmero (sessões caem no restart).');
  }
  const authStore = options.authStore ?? prismaAuthStore;

  await app.register(cors, {
    origin: corsOrigins(),
    credentials: true,
  });

  await app.register(multipart, {
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  // Auth/RBAC + rate limiting + headers de segurança valem para tudo que é
  // registrado depois deste plugin.
  await app.register(authPlugin, {
    store: authStore,
    secret: authSecret,
    rateLimit: { ...env.rateLimit, ...options.rateLimit },
  });

  // Antes das rotas: o Fastify só herda o tratador já definido.
  app.setErrorHandler(async (error: FastifyError, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Dados inválidos na requisição',
        issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    if (error instanceof PortalError) {
      request.log.warn({ portal: error.toJSON() }, 'Falha ao acessar portal');
      return reply.status(502).send({
        error: error.code,
        message: error.message,
        portal: error.portal,
        endpoint: error.endpoint,
        durationMs: Math.round(error.durationMs),
        correlationId: error.correlationId,
      });
    }

    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'Erro não tratado');

    return reply.status(status).send({
      error: status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
      message: status >= 500 && env.isProduction ? 'Erro interno no servidor' : error.message,
    });
  });

  // Dado pessoal sai minimizado para quem não opera a plataforma.
  app.addHook('preSerialization', async (req, _reply, payload) =>
    req.authUser?.role === 'admin' || req.authUser?.role === 'analyst' ? payload : redactForPublic(payload)
  );

  await app.register(healthRoutes);
  await app.register(authRoutes, {
    prefix: '/api/auth',
    store: authStore,
    secret: authSecret,
    tokenTtlSeconds: env.auth.tokenTtlSeconds,
  });
  await app.register(diagnosticsRoutes, { prefix: '/api/diagnostics' });

  await app.register(municipalitiesRoutes, { prefix: '/api/municipalities' });
  await app.register(procurementsRoutes, { prefix: '/api/procurements' });
  await app.register(contractsRoutes, { prefix: '/api/contracts' });
  await app.register(suppliersRoutes, { prefix: '/api/suppliers' });
  await app.register(paymentsRoutes, { prefix: '/api/payments' });
  await app.register(findingsRoutes, { prefix: '/api/findings' });
  await app.register(analyticsRoutes, { prefix: '/api/analytics' });
  await app.register(collectionsRoutes, { prefix: '/api/collections' });
  await app.register(importsRoutes, { prefix: '/api/imports' });
  await app.register(exportsRoutes, { prefix: '/api/exports' });
  await app.register(logsRoutes, { prefix: '/api/logs' });
  await app.register(catalogRoutes, { prefix: '/api/catalog' });
  await app.register(integrationsRoutes, { prefix: '/api/integrations' });
  await app.register(schedulesRoutes, { prefix: '/api/schedules' });
  await app.register(intelligenceRoutes, { prefix: '/api/intelligence' });
  await app.register(searchRoutes, { prefix: '/api/search' });
  await app.register(analysisRoutes, { prefix: '/api/analysis' });
  await app.register(dashboardRoutes, { prefix: '/api/dashboard' });
  await app.register(settingsRoutes, { prefix: '/api/settings' });
  await app.register(territorialRoutes, { prefix: '/api/territorial' });
  await app.register(mappingRoutes, { prefix: '/api/mapping' });
  await app.register(citizenRoutes, { prefix: '/api/citizen' });

  app.setNotFoundHandler(async (request, reply) =>
    reply.status(404).send({
      error: 'NOT_FOUND',
      message: `Rota não encontrada: ${request.method} ${request.url}`,
    })
  );

  return app;
}
