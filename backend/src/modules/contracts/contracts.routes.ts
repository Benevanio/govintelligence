import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';

export async function contractsRoutes(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    const {
      municipalityId,
      supplierId,
      status,
      search,
      year,
      organ,
      sort,
      flow,
      page = '1',
      limit = '20',
    } = req.query as Record<string, string>;

    // Teto de paginação (Fase 6): limit máximo 200, page mínimo 1.
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const yearNum = /^\d{4}$/.test(year ?? '') ? Number(year) : undefined;
    const where = {
      ...(municipalityId && { municipalityId }),
      ...(supplierId && { supplierId }),
      ...(status && { status }),
      ...(organ && { organ }),
      ...(flow === 'expense' && { isRevenue: false }),
      ...(yearNum && {
        startDate: { gte: new Date(Date.UTC(yearNum, 0, 1)), lt: new Date(Date.UTC(yearNum + 1, 0, 1)) },
      }),
      ...(search && {
        OR: [
          { contractNumber: { contains: search, mode: 'insensitive' as const } },
          { object: { contains: search, mode: 'insensitive' as const } },
          { organ: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.contract.findMany({
        where,
        include: {
          municipality: { select: { city: true, state: true } },
          supplier: { select: { name: true, document: true } },
          amendments: true,
          _count: { select: { amendments: true, payments: true } },
        },
        orderBy:
          sort === 'value'
            ? { currentValue: { sort: 'desc', nulls: 'last' } }
            : { startDate: { sort: 'desc', nulls: 'last' } },
        skip,
        take: limitNum,
      }),
      prisma.contract.count({ where }),
    ]);

    const itemsWithStats = items.map((c) => ({
      ...c,
      amendmentCount: c._count.amendments,
      paymentCount: c._count.payments,
      increasePercentage:
        c.initialValue && c.currentValue
          ? (((Number(c.currentValue) - Number(c.initialValue)) / Number(c.initialValue)) * 100).toFixed(2)
          : null,
    }));

    return reply.send({
      items: itemsWithStats,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  });

  app.get('/:id', async (req, reply) => {
    const { id } = req.params as { id: string };

    const contract = await prisma.contract.findUnique({
      where: { id },
      include: {
        municipality: true,
        supplier: true,
        procurement: true,
        amendments: { orderBy: { date: 'asc' } },
        payments: { orderBy: { paymentDate: 'desc' } },
      },
    });

    if (!contract) return reply.status(404).send({ error: 'Not found' });
    return reply.send(contract);
  });

  app.get('/stats/amendments', async (req, reply) => {
    const { municipalityId } = req.query as Record<string, string>;

    const contracts = await prisma.contract.findMany({
      where: {
        ...(municipalityId && { municipalityId }),
        amendments: { some: {} },
      },
      take: 2000,
      include: {
        supplier: { select: { name: true } },
        amendments: true,
      },
    });

    const result = contracts
      .map((c) => ({
        id: c.id,
        contractNumber: c.contractNumber,
        object: c.object,
        supplier: c.supplier?.name,
        initialValue: c.initialValue,
        currentValue: c.currentValue,
        amendmentCount: c.amendments.length,
        increasePercentage:
          c.initialValue && c.currentValue
            ? (((Number(c.currentValue) - Number(c.initialValue)) / Number(c.initialValue)) * 100).toFixed(2)
            : null,
      }))
      .sort((a, b) => b.amendmentCount - a.amendmentCount);

    return reply.send(result);
  });
}
