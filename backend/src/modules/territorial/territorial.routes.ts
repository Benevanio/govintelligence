import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma';
import { parsePagination, pageMeta } from '../../lib/pagination';
import { tdb } from './db';
import { syncTerritorialBase } from './ibge-territorial';
import {
  ensureMunicipalitiesForUf,
  ensureTerritorialBase,
  isValidUf,
} from './auto-sync';
import { recomputeCoverage } from './coverage';
import { enqueueDiscovery, processDiscoveryQueue, buildDiscoveryQueries } from './discovery';
import { importComarcas, parseComarcaRows, registerInstitution } from './comarcas';
import {
  COVERAGE_LABELS,
  HONEST_TEXT,
  INSTITUTION_CHECKLIST,
  SOURCE_KIND_LABELS,
  SOURCE_KINDS,
} from './types';

/**
 * Painel nacional territorial (20.7): Brasil → Região → Estado → Município
 * → Instituição → Fonte, e Tribunal → Comarca → Municípios.
 * Leitura pública (Seção 19); escrita analyst+ (RBAC em auth/rbac.ts).
 * Indicadores calculados dos registros reais; lacuna exibida com os
 * textos honestos da 20.11.
 */
export async function territorialRoutes(app: FastifyInstance) {
  app.get('/overview', async (_req, reply) => {
    const autoSync = await ensureTerritorialBase();
    const [
      regions, states, municipalities, institutions, sources, courts, districts,
      districtLinks, coverageByStatus, jobsPending, events,
    ] = await Promise.all([
      tdb.region.count(),
      tdb.state.count(),
      prisma.municipality.count(),
      tdb.municipalInstitution.count(),
      tdb.territorialSource.count(),
      tdb.court.count(),
      tdb.judicialDistrict.count(),
      tdb.districtMunicipality.count(),
      tdb.coverageRecord.groupBy({ by: ['status'], _count: { _all: true } }),
      tdb.discoveryJob.count({ where: { status: { in: ['pending', 'running'] } } }),
      tdb.territorialEvent.count(),
    ]);
    const mapped = await tdb.coverageRecord.count({
      where: { status: { not: 'not_mapped' } },
    });
    return reply.send({
      autoSync,
      territorial: { regions, states, municipalities },
      institutions,
      sources,
      judiciary: { courts, districts, districtMunicipalityLinks: districtLinks },
      coverage: {
        municipalitiesWithRecord: mapped,
        byStatus: coverageByStatus.map((r) => ({
          status: r.status,
          label: COVERAGE_LABELS[r.status as keyof typeof COVERAGE_LABELS] ?? r.status,
          count: (r._count as { _all: number })._all,
        })),
        note: 'Cobertura territorial (cadastro IBGE) não é cobertura de dados: município cadastrado sem fonte evidenciada permanece mapeado/não mapeado, nunca monitorado.',
      },
      discoveryJobsPending: jobsPending,
      territorialEvents: events,
      honestText: HONEST_TEXT,
    });
  });

  app.get('/regions', async (_req, reply) => {
    // Carga automática: base vazia busca o IBGE na hora (sem login/cadastro).
    await ensureTerritorialBase();
    const regions = await tdb.region.findMany({
      orderBy: { ibgeId: 'asc' },
      include: { states: { orderBy: { name: 'asc' } }, _count: { select: { municipalities: true } } },
    });
    return reply.send(regions);
  });

  app.get('/states', async (req, reply) => {
    await ensureTerritorialBase();
    const { region } = req.query as { region?: string };
    const states = await tdb.state.findMany({
      where: region ? { region: { sigla: region.toUpperCase() } } : {},
      orderBy: { name: 'asc' },
      include: {
        region: true,
        _count: { select: { municipalities: true } },
      },
    });
    // Indicador estadual de cobertura a partir dos registros reais.
    const coverage = await prisma.municipality.groupBy({
      by: ['state'],
      _count: { _all: true },
    });
    return reply.send({ states, municipalitiesByUf: coverage });
  });

  app.get('/municipalities', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    // Selecionou a UF → municípios carregam sozinhos do IBGE se a UF ainda
    // não estiver na base. Sem UF e base vazia → sincroniza a base inteira.
    let autoSync;
    if (q.uf) {
      if (!isValidUf(q.uf)) {
        return reply.status(400).send({ error: `UF inválida: ${q.uf}` });
      }
      autoSync = await ensureMunicipalitiesForUf(q.uf);
    } else {
      autoSync = await ensureTerritorialBase();
    }
    const { page, limit, skip } = parsePagination(q, { limit: 50 });
    const where: Record<string, unknown> = {};
    if (q.uf) where.state = q.uf.toUpperCase();
    if (q.region) where.regionRef = { sigla: q.region.toUpperCase() };
    if (q.search) where.city = { contains: q.search, mode: 'insensitive' };
    if (q.coverageStatus) where.coverage = { status: q.coverageStatus };
    if (q.unmapped === 'true') {
      where.OR = [{ coverage: null }, { coverage: { status: 'not_mapped' } }];
    }
    const [total, items] = await Promise.all([
      prisma.municipality.count({ where: where as never }),
      prisma.municipality.findMany({
        where: where as never,
        orderBy: [{ state: 'asc' }, { city: 'asc' }],
        skip,
        take: limit,
        select: {
          id: true, city: true, state: true, ibgeCode: true, population: true,
          latitude: true, longitude: true, coordinateSource: true,
        },
      }),
    ]);
    const coverageRows = await tdb.coverageRecord.findMany({
      where: { municipalityId: { in: items.map((m) => m.id) } },
    });
    const byMunicipality = new Map(coverageRows.map((c) => [String(c.municipalityId), c]));
    return reply.send({
      ...pageMeta(total, page, limit),
      autoSync,
      items: items.map((m) => {
        const c = byMunicipality.get(m.id);
        return {
          ...m,
          coordinatesNote: m.latitude == null ? HONEST_TEXT.coordinatesUnavailable : undefined,
          coverage: c
            ? {
                status: c.status,
                label: COVERAGE_LABELS[c.status as keyof typeof COVERAGE_LABELS] ?? c.status,
                coveragePercent: c.coveragePercent,
                pending: c.pending,
              }
            : { status: 'not_mapped', label: COVERAGE_LABELS.not_mapped, coveragePercent: 0, pending: [] },
        };
      }),
    });
  });

  app.get('/municipalities/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const municipality = await prisma.municipality.findUnique({ where: { id } });
    if (!municipality) return reply.status(404).send({ error: 'Município não encontrado' });

    const [institutions, sources, districtLinks, coverage, events] = await Promise.all([
      tdb.municipalInstitution.findMany({
        where: { municipalityId: id },
        orderBy: [{ branch: 'asc' }, { kind: 'asc' }],
      }),
      tdb.territorialSource.findMany({
        where: { municipalityId: id },
        orderBy: [{ kind: 'asc' }, { status: 'asc' }],
      }),
      tdb.districtMunicipality.findMany({
        where: { municipalityId: id },
        include: { district: { include: { court: true, units: true } } },
      }),
      tdb.coverageRecord.findUnique({ where: { municipalityId: id } }),
      tdb.territorialEvent.findMany({
        where: { municipalityId: id },
        orderBy: { detectedAt: 'desc' },
        take: 50,
      }),
    ]);

    const checklist = INSTITUTION_CHECKLIST.map((item) => {
      const found = institutions.filter((i) => i.kind === item.kind);
      return {
        ...item,
        institutions: found,
        note: found.length === 0 ? HONEST_TEXT.sourceNotIdentified : undefined,
      };
    });
    const sourceChecklist = SOURCE_KINDS.map((kind) => {
      const found = sources.filter((s) => s.kind === kind);
      return {
        kind,
        label: SOURCE_KIND_LABELS[kind],
        sources: found,
        note:
          found.length === 0
            ? HONEST_TEXT.sourceNotIdentified
            : found.every((s) => s.status === 'unavailable')
              ? HONEST_TEXT.sourceUnavailable
              : found.some((s) => s.status === 'integration_pending')
                ? HONEST_TEXT.integrationPending
                : found.every((s) => s.status === 'pending_validation')
                  ? HONEST_TEXT.unverified
                  : undefined,
      };
    });

    return reply.send({
      municipality,
      coordinatesNote:
        municipality.latitude == null ? HONEST_TEXT.coordinatesUnavailable : undefined,
      coverage: coverage
        ? {
            ...coverage,
            label:
              COVERAGE_LABELS[coverage.status as keyof typeof COVERAGE_LABELS] ?? coverage.status,
          }
        : { status: 'not_mapped', label: COVERAGE_LABELS.not_mapped, coveragePercent: 0, pending: [] },
      institutions: checklist,
      sources: sourceChecklist,
      judiciary: {
        districts: districtLinks,
        note: districtLinks.length === 0 ? HONEST_TEXT.districtNotMapped : undefined,
      },
      events,
      discoveryQueries: buildDiscoveryQueries(municipality.city, municipality.state),
    });
  });

  app.get('/courts', async (_req, reply) => {
    const courts = await tdb.court.findMany({
      orderBy: [{ uf: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { districts: true } } },
    });
    return reply.send({
      courts,
      note:
        courts.length === 0
          ? 'Nenhum tribunal/comarca importado ainda. ' + HONEST_TEXT.districtNotMapped
          : undefined,
    });
  });

  app.get('/districts', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const { page, limit, skip } = parsePagination(q, { limit: 50 });
    const where: Record<string, unknown> = {};
    if (q.uf) where.uf = q.uf.toUpperCase();
    if (q.courtId) where.courtId = q.courtId;
    if (q.search) where.name = { contains: q.search, mode: 'insensitive' };
    const [total, items] = await Promise.all([
      tdb.judicialDistrict.count({ where }),
      tdb.judicialDistrict.findMany({
        where,
        orderBy: [{ uf: 'asc' }, { name: 'asc' }],
        skip,
        take: limit,
        include: {
          court: true,
          units: true,
          municipalities: { include: { municipality: { select: { id: true, city: true, state: true, ibgeCode: true } } } },
        },
      }),
    ]);
    return reply.send({ ...pageMeta(total, page, limit), items });
  });

  app.get('/coverage', async (req, reply) => {
    const q = req.query as { uf?: string };
    const byStatus = await tdb.coverageRecord.groupBy({
      by: ['status'],
      _count: { _all: true },
      _avg: { coveragePercent: true },
    });
    const totalMunicipalities = await prisma.municipality.count(
      q.uf ? { where: { state: q.uf.toUpperCase() } } : undefined
    );
    return reply.send({
      totalMunicipalities,
      byStatus: byStatus.map((r) => ({
        status: r.status,
        label: COVERAGE_LABELS[r.status as keyof typeof COVERAGE_LABELS] ?? r.status,
        count: (r._count as { _all: number })._all,
        averageCoveragePercent: (r._avg as { coveragePercent: number | null }).coveragePercent,
      })),
      note: 'Percentual comprovado calculado de evidências; cadastro IBGE sozinho não conta como monitoramento.',
    });
  });

  app.get('/events', async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    const { page, limit, skip } = parsePagination(q, { limit: 50 });
    const where: Record<string, unknown> = {};
    if (q.municipalityId) where.municipalityId = q.municipalityId;
    if (q.type) where.type = q.type;
    const [total, items] = await Promise.all([
      tdb.territorialEvent.count({ where }),
      tdb.territorialEvent.findMany({ where, orderBy: { detectedAt: 'desc' }, skip, take: limit }),
    ]);
    return reply.send({ ...pageMeta(total, page, limit), items });
  });

  // ---- Escrita (analyst+) -------------------------------------------------

  app.post('/sync-ibge', async (_req, reply) => {
    const result = await syncTerritorialBase();
    return reply.send(result);
  });

  const discoverySchema = z.object({
    municipalityId: z.string().min(1).optional(),
    uf: z.string().length(2).optional(),
    runNow: z.boolean().optional().default(false),
    concurrency: z.number().int().min(1).max(10).optional(),
  });
  app.post('/discovery/enqueue', async (req, reply) => {
    const parsed = discoverySchema.parse(req.body ?? {});
    let enqueued = 0;
    if (parsed.municipalityId) {
      await enqueueDiscovery(parsed.municipalityId);
      enqueued = 1;
    } else if (parsed.uf) {
      const municipalities = await prisma.municipality.findMany({
        where: { state: parsed.uf.toUpperCase() },
        select: { id: true },
        take: 600,
      });
      for (const m of municipalities) {
        await enqueueDiscovery(m.id);
        enqueued++;
      }
    } else {
      return reply.status(400).send({ error: 'Informe municipalityId ou uf.' });
    }
    const run = parsed.runNow
      ? await processDiscoveryQueue({ concurrency: parsed.concurrency })
      : undefined;
    return reply.send({ enqueued, run });
  });

  app.post('/discovery/run', async (req, reply) => {
    const parsed = z
      .object({ concurrency: z.number().int().min(1).max(10).optional(), limit: z.number().int().min(1).max(500).optional() })
      .parse(req.body ?? {});
    return reply.send(await processDiscoveryQueue(parsed));
  });

  const institutionSchema = z.object({
    municipalityId: z.string().min(1),
    branch: z.enum(['executive', 'legislative', 'control', 'judiciary', 'other']),
    kind: z.string().min(1).max(60),
    name: z.string().min(1).max(300),
    officialUrl: z.string().url().optional(),
    sourceUrl: z.string().url(),
    evidence: z.string().max(2000).optional(),
    confirmVerified: z.boolean().optional(),
  });
  app.post('/institutions', async (req, reply) => {
    const parsed = institutionSchema.parse(req.body);
    return reply.status(201).send(await registerInstitution(parsed as Required<Pick<typeof parsed, 'municipalityId' | 'branch' | 'kind' | 'name' | 'sourceUrl'>> & typeof parsed));
  });

  const sourceValidateSchema = z.object({
    status: z.enum([
      'identified', 'integration_pending', 'integrated', 'monitoring_operational',
      'unavailable', 'nonexistent', 'unverified',
    ]),
    evidence: z.string().max(2000).optional(),
  });
  app.post('/sources/:id/validate', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = sourceValidateSchema.parse(req.body);
    const source = await tdb.territorialSource.findUnique({ where: { id } });
    if (!source) return reply.status(404).send({ error: 'Fonte não encontrada' });
    const updated = await tdb.territorialSource.update({
      where: { id },
      data: {
        status: parsed.status,
        evidence: parsed.evidence ?? source.evidence,
        lastCheckedAt: new Date(),
        ...(parsed.status === 'monitoring_operational' ? { lastCollectedAt: new Date() } : {}),
      },
    });
    await tdb.territorialEvent.create({
      data: {
        municipalityId: source.municipalityId,
        sourceId: id,
        type: parsed.status === 'unavailable' ? 'source_unavailable' : 'coverage_change',
        title: `Fonte ${source.kind} (${source.domain}) marcada como ${parsed.status}`,
        evidenceUrl: String(source.url),
        method: 'manual',
      },
    }).catch(() => undefined);
    await recomputeCoverage(String(source.municipalityId)).catch(() => undefined);
    return reply.send(updated);
  });

  const comarcaImportSchema = z.object({
    sourceUrl: z.string().url(),
    csv: z.string().min(1).optional(),
    rows: z.array(z.record(z.string(), z.unknown())).optional(),
  });
  app.post('/comarcas/import', async (req, reply) => {
    const parsed = comarcaImportSchema.parse(req.body);
    const rows = parseComarcaRows(parsed.csv ?? parsed.rows ?? []);
    if (rows.length === 0) {
      return reply.status(400).send({
        error: 'Nenhuma linha válida. Esperado: tribunal, comarca, uf, codigo_ibge (7 dígitos) por linha.',
      });
    }
    return reply.send(await importComarcas({ rows, sourceUrl: parsed.sourceUrl }));
  });

  app.post('/coverage/recompute', async (req, reply) => {
    const parsed = z.object({ municipalityId: z.string().min(1) }).parse(req.body);
    return reply.send(await recomputeCoverage(parsed.municipalityId));
  });
}
