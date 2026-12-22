import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ensureMunicipalitiesForUf } from '../territorial/auto-sync';
import { looksLikeCpf } from '../../lib/privacy';
import {
  findMunicipality, getAssets, getCoverage, getOfficials, getOrgans, getOverview,
  getSpending, getSuppliers, listMunicipalities, type CitizenMunicipality,
} from './citizen.service';

/** API pública, somente leitura, da página do município. `ref` = código IBGE ou id. */

const year = z.coerce.number().int().min(2000).max(2100).optional();
const paging = {
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
const yearQuery = z.object({ year });
const suppliersQuery = z.object({ year, search: z.string().trim().max(120).optional(), ...paging });
const assetsQuery = z.object({
  nature: z.enum(['acquisition', 'maintenance', 'rental', 'fuel', 'disposal', 'other']).optional(),
  ...paging,
});

export async function citizenRoutes(app: FastifyInstance) {
  const forMunicipality =
    (handler: (m: CitizenMunicipality, req: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      const municipality = await findMunicipality((req.params as { ref: string }).ref);
      if (!municipality) {
        return reply.status(404).send({ error: 'MUNICIPALITY_NOT_FOUND', message: 'Município não encontrado.' });
      }
      const body = await handler(municipality, req, reply);
      return reply.sent ? reply : reply.send(body);
    };

  app.get('/coverage', async () => ({ states: await getCoverage() }));

  app.get('/states/:uf/municipalities', async (req) => {
    const uf = z.string().regex(/^[A-Za-z]{2}$/).parse((req.params as { uf: string }).uf).toUpperCase();
    await ensureMunicipalitiesForUf(uf);
    return { items: await listMunicipalities(uf) };
  });

  app.get('/municipalities/:ref', forMunicipality((m) => getOverview(m)));

  app.get('/municipalities/:ref/spending', forMunicipality((m, req) =>
    getSpending(m, yearQuery.parse(req.query).year)));

  app.get('/municipalities/:ref/organs', forMunicipality(async (m, req) => ({
    items: await getOrgans(m.id, yearQuery.parse(req.query).year),
  })));

  app.get('/municipalities/:ref/suppliers', forMunicipality(async (m, req, reply) => {
    const query = suppliersQuery.parse(req.query);
    if (query.search && looksLikeCpf(query.search)) {
      return reply.status(400).send({
        error: 'CPF_SEARCH_NOT_ALLOWED',
        message: 'Por proteção de dados, não é possível buscar por CPF. Busque pelo nome.',
      });
    }
    const { items, count, total } = await getSuppliers(m.id, query);
    return { items, totalValue: total, total: count, page: query.page, pages: Math.max(1, Math.ceil(count / query.limit)) };
  }));

  app.get('/municipalities/:ref/officials', forMunicipality((m) => getOfficials(m)));

  app.get('/municipalities/:ref/assets', forMunicipality(async (m, req) => {
    const query = assetsQuery.parse(req.query);
    const result = await getAssets(m, query);
    return { ...result, page: query.page, pages: Math.max(1, Math.ceil(result.total / query.limit)) };
  }));
}
