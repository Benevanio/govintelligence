import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';

/**
 * GET /api/logs — leitura paginada do SystemLog.
 * Este módulo era importado por main.ts mas não existia no repositório,
 * o que quebrava o build; criado seguindo o padrão das demais rotas.
 */
export async function logsRoutes(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    const { level, action, page = '1', limit = '50' } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 50));
    const where = {
      ...(level && { level }),
      ...(action && { action }),
    };

    const [items, total] = await Promise.all([
      prisma.systemLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
      }),
      prisma.systemLog.count({ where }),
    ]);

    return reply.send({
      items,
      total,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(total / limitNum),
    });
  });
}
