import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';
import { looksLikeCpf } from '../../lib/privacy';

export async function suppliersRoutes(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    const { municipalityId, search, page = '1', limit = '20' } = req.query as Record<string, string>;

    // Teto de paginação (Fase 6): limit máximo 200, page mínimo 1.
    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    if (search && looksLikeCpf(search)) {
      return reply.status(400).send({
        error: 'CPF_SEARCH_NOT_ALLOWED',
        message: 'Por proteção de dados, não é possível buscar por CPF. Busque pelo nome ou CNPJ.',
      });
    }
    const cnpj = search?.replace(/\D/g, '');

    const where = {
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' as const } },
          ...(cnpj?.length === 14 ? [{ document: cnpj }] : []),
          { city: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
      ...(municipalityId && {
        AND: [
          {
            OR: [
              { contracts: { some: { municipalityId } } },
              { payments: { some: { municipalityId } } },
            ],
          },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      prisma.supplier.findMany({
        where,
        include: {
          _count: {
            select: { contracts: true, procurements: true, payments: true },
          },
        },
        orderBy: { name: 'asc' },
        skip,
        take: limitNum,
      }),
      prisma.supplier.count({ where }),
    ]);

    return reply.send({
      items,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  });

  app.get('/:id', async (req, reply) => {
    const { id } = req.params as { id: string };

    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        contracts: {
          include: { municipality: { select: { city: true, state: true } } },
          orderBy: { startDate: 'desc' },
        },
        procurements: {
          include: { procurement: { select: { processNumber: true, object: true, year: true, modality: true } } },
        },
        payments: {
          orderBy: { paymentDate: 'desc' },
          take: 20,
        },
      },
    });

    if (!supplier) return reply.status(404).send({ error: 'Not found' });

    const totalContracts = supplier.contracts.reduce(
      (sum, c) => sum + (c.isRevenue ? 0 : Number(c.currentValue || c.initialValue || 0)),
      0
    );
    const totalPayments = supplier.payments.reduce((sum, p) => sum + Number(p.value || 0), 0);

    return reply.send({
      ...supplier,
      totalContractValue: totalContracts,
      totalPayments,
    });
  });

  app.get('/ranking/:municipalityId', async (req, reply) => {
    const { municipalityId } = req.params as { municipalityId: string };

    const contracts = await prisma.contract.findMany({
      where: { municipalityId, isRevenue: false, supplierId: { not: null } },
      include: { supplier: { select: { id: true, name: true, document: true } } },
    });

    const totalValue = contracts.reduce((sum, c) => sum + Number(c.currentValue || c.initialValue || 0), 0);

    const ranking = new Map<
      string,
      {
        supplierId: string;
        name: string;
        document: string | null;
        contractCount: number;
        totalValue: number;
        percentage: number;
      }
    >();

    for (const contract of contracts) {
      if (!contract.supplier) continue;
      const val = Number(contract.currentValue || contract.initialValue || 0);
      const existing = ranking.get(contract.supplierId!);
      if (existing) {
        existing.contractCount++;
        existing.totalValue += val;
        existing.percentage = totalValue > 0 ? (existing.totalValue / totalValue) * 100 : 0;
      } else {
        ranking.set(contract.supplierId!, {
          supplierId: contract.supplierId!,
          name: contract.supplier.name,
          document: contract.supplier.document,
          contractCount: 1,
          totalValue: val,
          percentage: totalValue > 0 ? (val / totalValue) * 100 : 0,
        });
      }
    }

    const result = Array.from(ranking.values()).sort((a, b) => b.totalValue - a.totalValue);

    return reply.send({ ranking: result, totalValue });
  });
}
