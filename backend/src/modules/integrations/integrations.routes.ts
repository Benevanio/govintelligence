import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { collectIbgeMunicipality } from './ibge.service';
import { collectSiconfiReport } from './siconfi.service';

/**
 * Rotas de integração Fase 2. Leitura fiscal pública (dado público coletado);
 * disparo de coleta exige analyst+ (ver rbac.ts).
 */
export async function integrationsRoutes(app: FastifyInstance) {
  app.get('/fiscal', async (req, reply) => {
    const { municipalityId, type, year } = req.query as Record<string, string>;
    const items = await prisma.fiscalReport.findMany({
      where: {
        ...(municipalityId && { municipalityId }),
        ...(type && { type }),
        ...(year && { year: Number.parseInt(year, 10) }),
      },
      include: {
        municipality: { select: { city: true, state: true, ibgeCode: true, population: true, populationYear: true } },
        _count: { select: { entries: true } },
      },
      orderBy: [{ year: 'desc' }, { period: 'desc' }],
      take: 100,
    });
    return reply.send({ items });
  });

  app.get('/fiscal/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const report = await prisma.fiscalReport.findUnique({
      where: { id },
      include: { entries: { orderBy: [{ annex: 'asc' }, { accountCode: 'asc' }] } },
    });
    if (!report) return reply.status(404).send({ error: 'Not found' });
    return reply.send(report);
  });

  app.get('/change-events', async (req, reply) => {
    const { municipalityId, entityType } = req.query as Record<string, string>;
    const items = await prisma.changeEvent.findMany({
      where: {
        ...(municipalityId && { municipalityId }),
        ...(entityType && { entityType }),
      },
      orderBy: { detectedAt: 'desc' },
      take: 200,
    });
    return reply.send({ items });
  });

  /**
   * Folha agregada (Fase 5): totais por competência e entradas com CPF
   * sempre mascarado como publicado. Leitura pública de dado público;
   * importação continua analyst+ em /api/imports.
   */
  app.get('/payroll', async (req, reply) => {
    const { municipalityId, year, month } = req.query as Record<string, string>;
    const where = {
      ...(municipalityId && { municipalityId }),
      ...(year && { year: Number.parseInt(year, 10) }),
      ...(month && { month: Number.parseInt(month, 10) }),
    };
    const [aggregate, byCompetence, items] = await Promise.all([
      prisma.payrollEntry.aggregate({
        where,
        _count: true,
        _sum: { grossAmount: true, deductionsAmount: true, netAmount: true },
      }),
      prisma.payrollEntry.groupBy({
        by: ['year', 'month'],
        where,
        _count: true,
        _sum: { grossAmount: true, netAmount: true },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        take: 24,
      }),
      prisma.payrollEntry.findMany({
        where,
        select: {
          id: true, year: true, month: true, role: true, organ: true,
          employmentType: true, grossAmount: true, deductionsAmount: true,
          netAmount: true, sourceUrl: true, collectedAt: true,
          publicServant: {
            select: { id: true, name: true, documentMasked: true, registration: true },
          },
          municipality: { select: { id: true, city: true, state: true } },
        },
        orderBy: [{ year: 'desc' }, { month: 'desc' }, { grossAmount: 'desc' }],
        take: 200,
      }),
    ]);
    return reply.send({
      summary: {
        entries: aggregate._count,
        gross: aggregate._sum.grossAmount ? Number(aggregate._sum.grossAmount) : null,
        deductions: aggregate._sum.deductionsAmount
          ? Number(aggregate._sum.deductionsAmount)
          : null,
        net: aggregate._sum.netAmount ? Number(aggregate._sum.netAmount) : null,
      },
      byCompetence: byCompetence.map((c) => ({
        year: c.year,
        month: c.month,
        entries: c._count,
        gross: c._sum.grossAmount ? Number(c._sum.grossAmount) : null,
        net: c._sum.netAmount ? Number(c._sum.netAmount) : null,
      })),
      items,
    });
  });

  app.post('/siconfi/collect', async (req, reply) => {
    const body = z
      .object({
        municipalityId: z.string().uuid(),
        type: z.enum(['RREO', 'RGF', 'DCA']),
        year: z.number().int().min(2000).max(2100),
        period: z.number().int().min(1).max(6).optional(),
        power: z.string().max(2).optional(),
      })
      .parse(req.body);
    const municipality = await prisma.municipality.findUnique({ where: { id: body.municipalityId } });
    if (!municipality) return reply.status(404).send({ error: 'Municipality not found' });
    if (!municipality.ibgeCode) {
      return reply.status(400).send({ error: 'Município sem código IBGE — SICONFI filtra por id_ente.' });
    }
    const result = await collectSiconfiReport({
      municipalityId: body.municipalityId as string,
      type: body.type as 'RREO' | 'RGF' | 'DCA',
      year: body.year as number,
      period: body.period,
      power: body.power,
      ibgeCode: municipality.ibgeCode,
    });
    return reply.status(201).send(result);
  });

  app.post('/ibge/collect', async (req, reply) => {
    const body = z.object({ municipalityId: z.string().uuid() }).parse(req.body);
    const municipality = await prisma.municipality.findUnique({ where: { id: body.municipalityId } });
    if (!municipality) return reply.status(404).send({ error: 'Municipality not found' });
    if (!municipality.ibgeCode) {
      return reply.status(400).send({ error: 'Município sem código IBGE.' });
    }
    const result = await collectIbgeMunicipality({
      municipalityId: municipality.id,
      ibgeCode: municipality.ibgeCode,
    });
    return reply.send(result);
  });
}
