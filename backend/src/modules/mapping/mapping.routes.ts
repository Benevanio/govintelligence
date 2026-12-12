import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';
import { getLatestMappingRun, getMappingRun, retryMapping, startMapping } from './mapping.service';

/**
 * Mapeamento completo do município (botão único), público e sem login
 * (Seção 19): qualquer visitante dispara, retoma e acompanha o progresso.
 * Anti-abuso sem cadastro: idempotência por município, cooldown após
 * concluir, rate limit por IP específico do disparo e fila com teto de
 * execuções simultâneas. Operador logado (analyst+/admin) fura o cooldown.
 * Configurações, exclusões, agendamentos e imports seguem no RBAC.
 */
export async function mappingRoutes(app: FastifyInstance) {
  const bypassCooldown = (req: { authUser?: { role: string } }) =>
    req.authUser?.role === 'admin' || req.authUser?.role === 'analyst';

  app.post('/municipalities/:id/start', async (req, reply) => {
    const { id } = req.params as { id: string };
    const municipality = await prisma.municipality.findUnique({ where: { id } });
    if (!municipality) return reply.status(404).send({ error: 'Município não encontrado' });
    const { run, alreadyRunning, cooldown } = await startMapping(id, {
      requestedById: req.authUser?.id,
      bypassCooldown: bypassCooldown(req),
    });
    if (cooldown) {
      return reply
        .header('Retry-After', String(cooldown.retryAfterSeconds))
        .status(200)
        .send({ ...run, alreadyRunning: false, cooldown });
    }
    return reply.status(alreadyRunning ? 200 : 201).send({ ...run, alreadyRunning, cooldown: null });
  });

  app.get('/municipalities/:id/latest', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = await getLatestMappingRun(id);
    return reply.send({ run });
  });

  app.get('/runs/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = await getMappingRun(id);
    if (!run) return reply.status(404).send({ error: 'Execução de mapeamento não encontrada' });
    return reply.send(run);
  });

  app.post('/runs/:id/retry', async (req, reply) => {
    const { id } = req.params as { id: string };
    const result = await retryMapping(id, { bypassCooldown: bypassCooldown(req) });
    if (!result) return reply.status(404).send({ error: 'Execução de mapeamento não encontrada' });
    if (result.cooldown) {
      return reply
        .header('Retry-After', String(result.cooldown.retryAfterSeconds))
        .status(200)
        .send({ ...result.run, cooldown: result.cooldown });
    }
    return reply.send({ ...result.run, cooldown: null });
  });
}
