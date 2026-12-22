import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { SCHEDULE_KINDS, nextRunAfter, runDueSchedules } from './schedule.service';

const scheduleBody = z.object({
  kind: z.enum(['collection', 'health_check', 'siconfi', 'ibge', 'report']),
  municipalityId: z.string().uuid().optional(),
  apiCatalogEntryId: z.string().uuid().optional(),
  intervalMinutes: z.number().int().min(1).max(60 * 24 * 31),
  enabled: z.boolean().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  nextRunAt: z.string().datetime().optional(),
});

/** Rotas de agendamento — admin (ver rbac.ts). */
export async function schedulesRoutes(app: FastifyInstance) {
  app.get('/', async (_req, reply) => {
    const items = await prisma.collectionSchedule.findMany({
      orderBy: { nextRunAt: 'asc' },
      take: 500, // teto de listagem (Fase 6)
      include: {
        municipality: { select: { city: true, state: true } },
        apiCatalogEntry: { select: { slug: true, name: true, status: true } },
      },
    });
    return reply.send({ items, kinds: SCHEDULE_KINDS });
  });

  app.post('/', async (req, reply) => {
    const body = scheduleBody.parse(req.body);
    if (body.kind === 'health_check' && !body.apiCatalogEntryId) {
      return reply.status(400).send({ error: 'health_check exige apiCatalogEntryId' });
    }
    if (body.kind !== 'health_check' && body.kind !== 'report' && !body.municipalityId) {
      return reply.status(400).send({ error: `${body.kind} exige municipalityId` });
    }
    const schedule = await prisma.collectionSchedule.create({
      data: {
        kind: body.kind,
        municipalityId: body.municipalityId,
        apiCatalogEntryId: body.apiCatalogEntryId,
        intervalMinutes: body.intervalMinutes,
        enabled: body.enabled ?? true,
        params: body.params as never,
        nextRunAt: body.nextRunAt ? new Date(body.nextRunAt) : nextRunAfter(new Date(), body.intervalMinutes),
      },
    });
    return reply.status(201).send(schedule);
  });

  app.patch('/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = scheduleBody.partial().parse(req.body);
    const schedule = await prisma.collectionSchedule.update({
      where: { id },
      data: {
        ...(body.intervalMinutes ? { intervalMinutes: body.intervalMinutes } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
        ...(body.params ? { params: body.params as never } : {}),
        ...(body.nextRunAt ? { nextRunAt: new Date(body.nextRunAt) } : {}),
      },
    });
    return reply.send(schedule);
  });

  app.delete('/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    await prisma.collectionSchedule.delete({ where: { id } });
    return reply.send({ success: true });
  });

  app.post('/run-due', async (_req, reply) => {
    const executed = await runDueSchedules();
    return reply.send({ executed });
  });
}
