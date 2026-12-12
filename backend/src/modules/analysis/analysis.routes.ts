import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { AiUnavailableError } from './ai';
import {
  alertDigest,
  dispatchDigest,
  generateReport,
  runAiAnalysis,
  runAnomalyDetection,
} from './analysis.service';

/**
 * Rotas da Fase 4 (Análise). Tudo analyst+ (ver rbac.ts): IA consome
 * provedor pago/configurado, anomalias e relatórios são operacionais.
 */
export async function analysisRoutes(app: FastifyInstance) {
  const aiBody = z.object({
    kind: z.enum(['summarize', 'explain_variation', 'qa', 'executive_report']),
    entityType: z.enum(['contract', 'document', 'fiscal']).optional(),
    entityId: z.string().uuid().optional(),
    municipalityId: z.string().uuid().optional(),
    question: z.string().min(3).max(1000).optional(),
  });

  app.post('/ai', async (req, reply) => {
    const body = aiBody.parse(req.body);
    if ((body.kind === 'summarize') && (!body.entityType || !body.entityId)) {
      return reply.status(400).send({ error: 'summarize exige entityType e entityId' });
    }
    if (body.kind === 'qa' && !body.question) {
      return reply.status(400).send({ error: 'qa exige question' });
    }
    try {
      const analysis = await runAiAnalysis({
        ...body,
        kind: body.kind,
        createdById: (req as { authUser?: { id: string } }).authUser?.id,
      });
      return reply.status(201).send(analysis);
    } catch (err) {
      if (err instanceof AiUnavailableError) {
        return reply.status(503).send({ error: err.code, message: err.message });
      }
      const e = err as Error & { statusCode?: number; code?: string };
      if (e.statusCode) {
        return reply.status(e.statusCode).send({ error: e.code ?? 'ANALYSIS_ERROR', message: e.message });
      }
      throw err;
    }
  });

  app.get('/ai', async (req, reply) => {
    const { municipalityId, kind } = req.query as Record<string, string>;
    const items = await prisma.aiAnalysis.findMany({
      where: {
        ...(municipalityId ? { municipalityId } : {}),
        ...(kind ? { kind } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return reply.send({ items });
  });

  app.get('/ai/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await prisma.aiAnalysis.findUnique({ where: { id } });
    if (!item) return reply.status(404).send({ error: 'Not found' });
    return reply.send(item);
  });

  app.post('/anomalies/run', async (req, reply) => {
    const body = z
      .object({ municipalityId: z.string().uuid().optional() })
      .parse(req.body ?? {});
    const result = await runAnomalyDetection(body.municipalityId);
    return reply.send(result);
  });

  app.post('/reports', async (req, reply) => {
    const body = z
      .object({
        kind: z.enum(['daily', 'weekly']).default('daily'),
        municipalityId: z.string().uuid().optional(),
      })
      .parse(req.body ?? {});
    const report = await generateReport({ ...body, kind: body.kind ?? 'daily', generatedBy: 'manual' });
    return reply.status(201).send(report);
  });

  app.get('/reports', async (req, reply) => {
    const { municipalityId, kind } = req.query as Record<string, string>;
    const items = await prisma.report.findMany({
      where: {
        ...(municipalityId ? { municipalityId } : {}),
        ...(kind ? { kind } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true, kind: true, municipalityId: true, periodStart: true,
        periodEnd: true, title: true, generatedBy: true, createdAt: true,
      },
    });
    return reply.send({ items });
  });

  app.get('/reports/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await prisma.report.findUnique({ where: { id } });
    if (!item) return reply.status(404).send({ error: 'Not found' });
    return reply.send(item);
  });

  app.get('/alerts/digest', async (req, reply) => {
    const { municipalityId } = req.query as Record<string, string>;
    return reply.send(await alertDigest(municipalityId));
  });

  app.post('/alerts/digest/dispatch', async (req, reply) => {
    const body = z
      .object({ municipalityId: z.string().uuid().optional() })
      .parse(req.body ?? {});
    const result = await dispatchDigest(body.municipalityId);
    // Sem webhook configurado: 200 com status declarado, nunca "enviado".
    return reply.send(result);
  });
}
