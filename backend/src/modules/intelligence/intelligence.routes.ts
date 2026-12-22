import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { looksLikeCpf } from '../../lib/privacy';
import { env } from '../../config/env';
import {
  googleCseProvider,
  parseManualResultsCsv,
  parseOsintTemplate,
  ProviderUnavailableError,
  renderOsintQuery,
} from './osint';
import { diffLines } from './documents';
import {
  fetchAndVersionDocument,
  ingestDiscoveredResults,
  recalculateCorrelations,
} from './intelligence.service';
import {
  mergeSearchHits,
  normalizeSearchQuery,
  parseSearchTypes,
  type SearchHit,
  type SearchType,
} from './search';

/**
 * Rotas da Fase 3 (Inteligência). Leitura pública: busca, documentos
 * descobertos e grafo de correlação (dados públicos). Escrita/execução:
 * analyst+; exclusão de consulta: admin (ver rbac.ts).
 */
export async function intelligenceRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------- consultas OSINT
  app.get('/osint/queries', async (_req, reply) => {
    const items = await prisma.osintQuery.findMany({
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
      take: 500, // teto de listagem (Fase 6)
      include: { _count: { select: { documents: true } } },
    });
    return reply.send({ items });
  });

  // Criação e atualização têm schemas separados: name/template são
  // obrigatórios e não-vazios na criação (coerente com OsintQuery no
  // Prisma); no PATCH, campo ausente significa "não alterar" — sem
  // default reaplicado e sem objeto parcial alimentando o create.
  const queryCreateBody = z.object({
    name: z.string().trim().min(3).max(120),
    template: z.string().trim().min(3).max(500),
    institution: z.string().trim().max(160).optional(),
    category: z.enum(['diario_oficial', 'edital', 'contrato', 'relatorio', 'geral']).default('geral'),
    enabled: z.boolean().default(true),
    intervalMinutes: z.number().int().min(60).optional(),
  });

  const queryUpdateBody = z.object({
    name: z.string().trim().min(3).max(120).optional(),
    template: z.string().trim().min(3).max(500).optional(),
    institution: z.string().trim().max(160).nullable().optional(),
    category: z.enum(['diario_oficial', 'edital', 'contrato', 'relatorio', 'geral']).optional(),
    enabled: z.boolean().optional(),
    intervalMinutes: z.number().int().min(60).nullable().optional(),
  });

  app.post('/osint/queries', async (req, reply) => {
    const body = queryCreateBody.parse(req.body);
    parseOsintTemplate(body.template); // valida operadores/variáveis
    const item = await prisma.osintQuery.create({
      data: {
        name: body.name,
        template: body.template,
        institution: body.institution,
        category: body.category,
        enabled: body.enabled,
        intervalMinutes: body.intervalMinutes,
      },
    });
    return reply.status(201).send(item);
  });

  app.patch('/osint/queries/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = queryUpdateBody.parse(req.body);
    if (body.template) parseOsintTemplate(body.template);
    const item = await prisma.osintQuery.update({
      where: { id },
      data: {
        ...(body.name !== undefined && { name: body.name }),
        ...(body.template !== undefined && { template: body.template }),
        ...(body.institution !== undefined && { institution: body.institution }),
        ...(body.category !== undefined && { category: body.category }),
        ...(body.enabled !== undefined && { enabled: body.enabled }),
        ...(body.intervalMinutes !== undefined && { intervalMinutes: body.intervalMinutes }),
      },
    });
    return reply.send(item);
  });

  app.delete('/osint/queries/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    await prisma.osintQuery.delete({ where: { id } });
    return reply.status(204).send();
  });

  const runBody = z.object({
    vars: z
      .object({
        municipio: z.string().optional(),
        uf: z.string().optional(),
        dominio: z.string().optional(),
        ano: z.string().optional(),
        orgao: z.string().optional(),
      })
      .default({}),
    municipalityId: z.string().uuid().optional(),
    limit: z.number().int().min(1).max(50).default(10),
  });

  app.post('/osint/queries/:id/run', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = runBody.parse(req.body ?? {});
    const query = await prisma.osintQuery.findUnique({ where: { id } });
    if (!query) return reply.status(404).send({ error: 'Not found' });
    if (!query.enabled) return reply.status(409).send({ error: 'Consulta desabilitada' });
    const provider = googleCseProvider(env.osint.googleCseApiKey, env.osint.googleCseCx);
    const availability = provider.available();
    if (!availability.ok) {
      // Indisponível declarado — nunca resultado falso nem scraping de buscador.
      return reply.status(503).send({
        error: 'OSINT_PROVIDER_UNAVAILABLE',
        message: `Execução automática indisponível: ${availability.reason}. Use a importação manual/CSV de resultados.`,
      });
    }
    const rendered = renderOsintQuery(query.template, body.vars);
    const results = await provider.search(rendered, body.limit);
    const ingest = await ingestDiscoveredResults({
      results,
      provider: provider.name,
      osintQueryId: query.id,
      municipalityId: body.municipalityId,
    });
    await prisma.osintQuery.update({ where: { id }, data: { lastRunAt: new Date() } });
    return reply.send({ query: rendered, provider: provider.name, ...ingest });
  });

  app.post('/osint/import-results', async (req, reply) => {
    const body = z
      .object({
        csv: z.string().min(1).max(1_000_000),
        osintQueryId: z.string().uuid().optional(),
        municipalityId: z.string().uuid().optional(),
      })
      .parse(req.body);
    const results = parseManualResultsCsv(body.csv);
    if (results.length === 0) {
      return reply.status(400).send({ error: 'Nenhum resultado válido no CSV (coluna url/link obrigatória)' });
    }
    const ingest = await ingestDiscoveredResults({
      results,
      provider: 'manual_csv',
      osintQueryId: body.osintQueryId,
      municipalityId: body.municipalityId,
    });
    return reply.send({ provider: 'manual_csv', total: results.length, ...ingest });
  });

  // ---------------------------------------------------------- documentos
  app.get('/documents', async (req, reply) => {
    const { municipalityId, validationStatus } = req.query as Record<string, string>;
    const items = await prisma.discoveredDocument.findMany({
      where: {
        ...(municipalityId && { municipalityId }),
        ...(validationStatus && { validationStatus }),
      },
      include: { _count: { select: { versions: true } } },
      orderBy: { discoveredAt: 'desc' },
      take: 200,
    });
    return reply.send({ items });
  });

  app.get('/documents/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const item = await prisma.discoveredDocument.findUnique({
      where: { id },
      include: {
        versions: {
          select: { id: true, version: true, contentHash: true, contentType: true, byteSize: true, fetchedAt: true, sourceUrl: true },
          orderBy: { version: 'desc' },
        },
        osintQuery: { select: { name: true, template: true, category: true } },
      },
    });
    if (!item) return reply.status(404).send({ error: 'Not found' });
    return reply.send(item);
  });

  app.post('/documents/:id/fetch', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const result = await fetchAndVersionDocument(id);
      return reply.send({
        changed: result.changed,
        version: result.version.version,
        contentHash: result.version.contentHash,
        contentType: result.version.contentType,
      });
    } catch (err) {
      if (err instanceof ProviderUnavailableError) throw err;
      const status = (err as { statusCode?: number }).statusCode ?? 502;
      return reply.status(status).send({
        error: (err as { code?: string }).code ?? 'FETCH_ERROR',
        message: err instanceof Error ? err.message : 'Falha ao buscar documento',
      });
    }
  });

  app.get('/documents/:id/compare', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { from, to } = req.query as Record<string, string>;
    const versions = await prisma.documentVersion.findMany({
      where: { documentId: id },
      orderBy: { version: 'asc' },
    });
    if (versions.length < 2) {
      return reply.status(409).send({ error: 'Documento tem menos de 2 versões para comparar' });
    }
    const fromVersion = from
      ? versions.find((v) => v.version === Number.parseInt(from, 10))
      : versions[versions.length - 2];
    const toVersion = to
      ? versions.find((v) => v.version === Number.parseInt(to, 10))
      : versions[versions.length - 1];
    if (!fromVersion || !toVersion) return reply.status(404).send({ error: 'Versão não encontrada' });
    if (fromVersion.extractedText == null || toVersion.extractedText == null) {
      return reply.status(422).send({
        error: 'TEXT_UNAVAILABLE',
        message: 'Comparação textual indisponível: alguma versão não tem texto extraído (ex.: PDF). Hashes disponíveis para conferência.',
        from: { version: fromVersion.version, contentHash: fromVersion.contentHash },
        to: { version: toVersion.version, contentHash: toVersion.contentHash },
      });
    }
    const diff = diffLines(fromVersion.extractedText, toVersion.extractedText);
    return reply.send({
      from: { version: fromVersion.version, contentHash: fromVersion.contentHash, fetchedAt: fromVersion.fetchedAt },
      to: { version: toVersion.version, contentHash: toVersion.contentHash, fetchedAt: toVersion.fetchedAt },
      added: diff.added.slice(0, 500),
      removed: diff.removed.slice(0, 500),
      addedCount: diff.added.length,
      removedCount: diff.removed.length,
      unchangedCount: diff.unchangedCount,
      similarity: diff.similarity,
    });
  });

  // ---------------------------------------------------------- sanções (importação)
  app.post('/sanctions/import', async (req, reply) => {
    const body = z
      .object({
        registry: z.enum(['CEIS', 'CNEP']),
        items: z
          .array(
            z.object({
              // document é obrigatório no domínio: é a chave de correlação
              // fornecedor ↔ sanção CEIS/CNEP. Registro sem documento não
              // entra — nada de valor fictício para preencher o campo.
              document: z.string().trim().min(11).max(20),
              name: z.string().trim().max(300).optional(),
              sanctionType: z.string().trim().max(200).optional(),
              organ: z.string().trim().max(300).optional(),
              externalId: z.string().trim().min(1).max(200),
              sourceUrl: z.string().url().optional(),
            })
          )
          .min(1)
          .max(1000),
      })
      .parse(req.body);
    let upserted = 0;
    for (const item of body.items) {
      await prisma.supplierSanction.upsert({
        where: { registry_externalId: { registry: body.registry, externalId: item.externalId } },
        update: {
          document: item.document,
          name: item.name,
          sanctionType: item.sanctionType,
          organ: item.organ,
          externalId: item.externalId,
          sourceUrl: item.sourceUrl,
          collectedAt: new Date(),
        },
        create: {
          registry: body.registry,
          document: item.document,
          name: item.name,
          sanctionType: item.sanctionType,
          organ: item.organ,
          externalId: item.externalId,
          sourceUrl: item.sourceUrl,
          collectedAt: new Date(),
        },
      });
      upserted++;
    }
    return reply.send({ registry: body.registry, upserted });
  });

  // ---------------------------------------------------------- correlação
  app.post('/correlations/recalculate', async (_req, reply) => {
    const result = await recalculateCorrelations();
    return reply.send(result);
  });

  app.get('/entities/:type/:id/graph', async (req, reply) => {
    const { type, id } = req.params as { type: string; id: string };
    const links = await prisma.entityLink.findMany({
      where: {
        OR: [
          { fromType: type, fromId: id },
          { toType: type, toId: id },
        ],
      },
      orderBy: { confidence: 'desc' },
      take: 200,
    });
    return reply.send({
      entity: { type, id },
      neighbors: links.map((link) => ({
        direction: link.fromType === type && link.fromId === id ? 'out' : 'in',
        type: link.fromType === type && link.fromId === id ? link.toType : link.fromType,
        id: link.fromType === type && link.fromId === id ? link.toId : link.fromId,
        relation: link.relation,
        confidence: link.confidence,
        method: link.method,
        evidence: link.evidence,
        createdAt: link.createdAt,
      })),
    });
  });
}

/** GET /api/search — full-text PostgreSQL com ranking e proveniência. */
export async function searchRoutes(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    const { q, type, limit } = req.query as Record<string, string>;
    let query: string;
    let types: SearchType[];
    try {
      query = normalizeSearchQuery(q ?? '');
      types = parseSearchTypes(type);
      if (looksLikeCpf(query)) throw new Error('Por proteção de dados, não é possível buscar por CPF.');
    } catch (err) {
      return reply.status(400).send({ error: 'VALIDATION_ERROR', message: (err as Error).message });
    }
    const take = Math.min(Math.max(Number.parseInt(limit ?? '20', 10) || 20, 1), 100);

    const queries: Record<SearchType, () => Promise<SearchHit[]>> = {
      procurement: () =>
        prisma.$queryRaw<SearchHit[]>`
          SELECT 'procurement' AS type, t.id, m.city, m.state, m."ibgeCode",
                 coalesce(object, "processNumber", 'Licitação') AS title,
                 organ AS snippet, "sourceUrl" AS "sourceUrl", "collectedAt" AS "collectedAt",
                 ts_rank(search_vector, websearch_to_tsquery('portuguese', ${query})) AS rank
          FROM procurements t JOIN municipalities m ON m.id = t."municipalityId"
          WHERE search_vector @@ websearch_to_tsquery('portuguese', ${query})
          ORDER BY rank DESC LIMIT ${take}`,
      contract: () =>
        prisma.$queryRaw<SearchHit[]>`
          SELECT 'contract' AS type, t.id, m.city, m.state, m."ibgeCode",
                 coalesce(object, "contractNumber", 'Contrato') AS title,
                 organ AS snippet, "sourceUrl" AS "sourceUrl", "collectedAt" AS "collectedAt",
                 ts_rank(search_vector, websearch_to_tsquery('portuguese', ${query})) AS rank
          FROM contracts t JOIN municipalities m ON m.id = t."municipalityId"
          WHERE search_vector @@ websearch_to_tsquery('portuguese', ${query})
          ORDER BY rank DESC LIMIT ${take}`,
      supplier: () =>
        prisma.$queryRaw<SearchHit[]>`
          SELECT 'supplier' AS type, id, name AS title,
                 document AS snippet, NULL AS "sourceUrl", "updatedAt" AS "collectedAt",
                 ts_rank(search_vector, websearch_to_tsquery('portuguese', ${query})) AS rank
          FROM suppliers
          WHERE search_vector @@ websearch_to_tsquery('portuguese', ${query})
          ORDER BY rank DESC LIMIT ${take}`,
      finding: () =>
        prisma.$queryRaw<SearchHit[]>`
          SELECT 'finding' AS type, id, title,
                 description AS snippet, "sourceUrl" AS "sourceUrl", "collectedAt" AS "collectedAt",
                 ts_rank(search_vector, websearch_to_tsquery('portuguese', ${query})) AS rank
          FROM analysis_findings
          WHERE search_vector @@ websearch_to_tsquery('portuguese', ${query})
          ORDER BY rank DESC LIMIT ${take}`,
      document: () =>
        prisma.$queryRaw<SearchHit[]>`
          SELECT 'document' AS type, id, coalesce(title, url) AS title,
                 snippet, url AS "sourceUrl", "discoveredAt" AS "collectedAt",
                 ts_rank(search_vector, websearch_to_tsquery('portuguese', ${query})) AS rank
          FROM discovered_documents
          WHERE search_vector @@ websearch_to_tsquery('portuguese', ${query})
          ORDER BY rank DESC LIMIT ${take}`,
    };

    const groups = await Promise.all(types.map((t) => queries[t]()));
    return reply.send({ query, types, items: mergeSearchHits(groups, take) });
  });
}
