import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { toPublicSettings } from './settings';

/**
 * Settings do site (Seção 19): GET público (só campos públicos),
 * PUT admin. Singleton id="site". Sem credencial de pagamento: apenas
 * chave Pix pública/link configurados pelo admin.
 */
export async function settingsRoutes(app: FastifyInstance) {
  app.get('/public', async (_req, reply) => {
    const row = await prisma.siteSettings.findUnique({ where: { id: 'site' } });
    return reply.send(toPublicSettings(row as Record<string, unknown> | null));
  });

  const body = z.object({
    showSupport: z.boolean().optional(),
    pixKey: z.string().max(140).nullable().optional(),
    pixPayload: z.string().max(1000).nullable().optional(),
    pixQrImageUrl: z.string().url().nullable().optional(),
    supportUrl: z.string().url().nullable().optional(),
    monthlyGoal: z.number().min(0).nullable().optional(),
    // Valor real registrado pelo admin; sem integração, nunca simulado.
    raisedAmount: z.number().min(0).nullable().optional(),
    description: z.string().max(2000).nullable().optional(),
    infrastructure: z.string().max(2000).nullable().optional(),
    costsDescription: z.string().max(2000).nullable().optional(),
    repositoryUrl: z.string().url().nullable().optional(),
  });

  app.put('/', async (req, reply) => {
    const data = body.parse(req.body ?? {});
    const row = await prisma.siteSettings.upsert({
      where: { id: 'site' },
      update: data,
      create: { id: 'site', ...data },
    });
    return reply.send(toPublicSettings(row as Record<string, unknown>));
  });
}
