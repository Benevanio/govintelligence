import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';
import { getLatestMappingRun, getMappingRun, retryMapping, startMapping } from './mapping.service';

/**
 * Mapeamento completo do município (botão único).
 * Leitura do progresso é pública (visitante acompanha sem login);
 * disparar/retomar exige analyst+ (RBAC em auth/rbac.ts).
 */
export async function mappingRoutes(app: FastifyInstance) {
  app.post('/municipalities/:id/start', async (req, reply) => {
    const { id } = req.params as { id: string };
    const municipality = await prisma.municipality.findUnique({ where: { id } });
    if (!municipality) return reply.status(404).send({ error: 'Município não encontrado' });
    const { run, alreadyRunning } = await startMapping(id, req.authUser?.id);
    return reply.status(alreadyRunning ? 200 : 201).send({ ...run, alreadyRunning });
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
    const run = await retryMapping(id);
    if (!run) return reply.status(404).send({ error: 'Execução de mapeamento não encontrada' });
    return reply.send(run);
  });
}
