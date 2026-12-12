import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';
import { runApiHealthCheck } from './api-health.service';

/**
 * Catálogo de APIs governamentais + monitoramento (GovIntelligence Fase 1).
 *
 * NOTA DE SEGURANÇA: como o restante do sistema, estas rotas ainda não têm
 * autenticação/RBAC — achado crítico registrado em docs/AUDITORIA.md.
 * Não expor em produção antes da Fase 1 de auth.
 */
export async function catalogRoutes(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    const { q, status, classification, institution, page = '1', limit = '50' } =
      req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const where = {
      ...(status && { status }),
      ...(classification && { classification }),
      ...(institution && { institution: { slug: institution } }),
      ...(q && {
        OR: [
          { name: { contains: q, mode: 'insensitive' as const } },
          { description: { contains: q, mode: 'insensitive' as const } },
          { slug: { contains: q, mode: 'insensitive' as const } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.apiCatalogEntry.findMany({
        where,
        include: { institution: true },
        orderBy: [{ status: 'asc' }, { name: 'asc' }],
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.apiCatalogEntry.count({ where }),
    ]);

    return reply.send({ items, total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum) });
  });

  app.get('/status/summary', async (_req, reply) => {
    const [byStatus, openIncidents, openAlerts] = await Promise.all([
      prisma.apiCatalogEntry.groupBy({ by: ['status'], _count: true }),
      prisma.apiIncident.count({ where: { status: 'open' } }),
      prisma.alert.count({ where: { status: 'open' } }),
    ]);
    return reply.send({ byStatus, openIncidents, openAlerts });
  });

  app.get('/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const entry = await prisma.apiCatalogEntry.findFirst({
      where: { OR: [{ id }, { slug: id }] },
      include: {
        institution: true,
        healthChecks: { orderBy: { checkedAt: 'desc' }, take: 20 },
        incidents: { orderBy: { openedAt: 'desc' }, take: 20 },
      },
    });
    if (!entry) {
      return reply.status(404).send({ error: 'NOT_FOUND', message: 'API não encontrada no catálogo' });
    }
    return reply.send(entry);
  });

  app.get('/:id/health-checks', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { page = '1', limit = '50' } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const entry = await prisma.apiCatalogEntry.findFirst({
      where: { OR: [{ id }, { slug: id }] },
      select: { id: true },
    });
    if (!entry) {
      return reply.status(404).send({ error: 'NOT_FOUND', message: 'API não encontrada no catálogo' });
    }

    const [items, total] = await Promise.all([
      prisma.apiHealthCheck.findMany({
        where: { apiCatalogEntryId: entry.id },
        orderBy: { checkedAt: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.apiHealthCheck.count({ where: { apiCatalogEntryId: entry.id } }),
    ]);

    return reply.send({ items, total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum) });
  });

  app.post('/:id/health-check', async (req, reply) => {
    const { id } = req.params as { id: string };
    const entry = await prisma.apiCatalogEntry.findFirst({
      where: { OR: [{ id }, { slug: id }] },
      select: { id: true },
    });
    if (!entry) {
      return reply.status(404).send({ error: 'NOT_FOUND', message: 'API não encontrada no catálogo' });
    }

    const outcome = await runApiHealthCheck(entry.id);
    if (outcome.skipped === 'circuit_open') {
      return reply.status(429).send({
        error: 'CIRCUIT_OPEN',
        message: 'Circuit breaker aberto após falhas consecutivas; probe pausado temporariamente.',
      });
    }
    return reply.send(outcome);
  });

  app.get('/alerts/list', async (req, reply) => {
    const { status = 'open', page = '1', limit = '50' } = req.query as Record<string, string>;
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));

    const [items, total] = await Promise.all([
      prisma.alert.findMany({
        where: { status },
        include: { apiCatalogEntry: { select: { slug: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.alert.count({ where: { status } }),
    ]);

    return reply.send({ items, total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum) });
  });

  app.patch('/alerts/:id/acknowledge', async (req, reply) => {
    const { id } = req.params as { id: string };
    const alert = await prisma.alert.update({
      where: { id },
      data: { status: 'acknowledged', acknowledgedAt: new Date() },
    });
    return reply.send(alert);
  });
}
