import { FastifyInstance } from 'fastify';
import { prisma } from '../../database/prisma';
import { parseDashboardFilters, perCapita, prioritizeAlerts } from './dashboard';

/**
 * GET /api/dashboard/overview — agregador da central de inteligência
 * (Fase 5). Leitura pública: só resume dado público já coletado, sempre
 * com proveniência (fonte/data) nos itens recentes. Filtros: state,
 * municipalityId, from, to, source (collectionMethod), severity.
 * Sem coleta, os totais são zero e `hasData=false` — o frontend mostra
 * estado vazio honesto em vez de número inventado.
 */
export async function dashboardRoutes(app: FastifyInstance) {
  app.get('/overview', async (req, reply) => {
    let f;
    try {
      f = parseDashboardFilters(req.query as Record<string, string | undefined>);
    } catch (err) {
      return reply.status(400).send({ error: 'VALIDATION_ERROR', message: (err as Error).message });
    }

    const municipalityWhere = {
      enabled: true,
      ...(f.state && { state: f.state }),
      ...(f.municipalityId && { id: f.municipalityId }),
    };
    const municipalities = await prisma.municipality.findMany({
      where: municipalityWhere,
      select: {
        id: true, city: true, state: true, ibgeCode: true,
        population: true, populationYear: true, populationSource: true,
        latitude: true, longitude: true, coordinateSource: true,
        _count: { select: { contracts: true, procurements: true, findings: true } },
      },
      orderBy: [{ state: 'asc' }, { city: 'asc' }],
    });
    const municipalityIds = municipalities.map((m) => m.id);
    const inScope = { municipalityId: { in: municipalityIds } };
    const dateRange = (field: string) =>
      f.from || f.to
        ? { [field]: { ...(f.from && { gte: f.from }), ...(f.to && { lte: f.to }) } }
        : {};
    const sourceWhere = f.source ? { collectionMethod: f.source } : {};

    const [
      contractsAgg, procurementsCount, paymentsAgg, findingsCount,
      recentContracts, recentProcurements, recentFindings,
      apiByStatus, openIncidents, openAlerts, recentDocuments, recentChanges,
    ] = await Promise.all([
      prisma.contract.aggregate({
        where: { ...inScope, ...sourceWhere, ...dateRange('startDate') },
        _count: true, _sum: { currentValue: true, initialValue: true },
      }),
      prisma.procurement.count({ where: { ...inScope, ...sourceWhere, ...dateRange('publicationDate') } }),
      prisma.payment.aggregate({
        where: { ...inScope, ...sourceWhere, ...dateRange('paymentDate') },
        _count: true, _sum: { value: true },
      }),
      prisma.analysisFinding.count({
        where: { ...inScope, dismissed: false, ...(f.severity && { severity: f.severity }) },
      }),
      prisma.contract.findMany({
        where: { ...inScope, ...sourceWhere, ...dateRange('startDate') },
        select: {
          id: true, contractNumber: true, object: true, organ: true,
          currentValue: true, initialValue: true, startDate: true, status: true,
          sourceUrl: true, collectionMethod: true, collectedAt: true,
          municipality: { select: { id: true, city: true, state: true } },
          supplier: { select: { id: true, name: true, document: true } },
        },
        orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
        take: 10,
      }),
      prisma.procurement.findMany({
        where: { ...inScope, ...sourceWhere, ...dateRange('publicationDate') },
        select: {
          id: true, processNumber: true, object: true, organ: true, modality: true,
          status: true, estimatedValue: true, awardedValue: true, publicationDate: true,
          sourceUrl: true, collectionMethod: true, collectedAt: true,
          municipality: { select: { id: true, city: true, state: true } },
        },
        orderBy: [{ publicationDate: 'desc' }, { createdAt: 'desc' }],
        take: 10,
      }),
      prisma.analysisFinding.findMany({
        where: { ...inScope, dismissed: false, ...(f.severity && { severity: f.severity }) },
        select: {
          id: true, title: true, description: true, severity: true, rule: true,
          sourceUrl: true, collectedAt: true, createdAt: true,
          municipality: { select: { id: true, city: true, state: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.apiCatalogEntry.groupBy({ by: ['status'], _count: true }),
      prisma.apiIncident.findMany({
        where: { status: 'open' },
        include: { apiCatalogEntry: { select: { slug: true, name: true, status: true } } },
        orderBy: { openedAt: 'desc' },
        take: 10,
      }),
      prisma.alert.findMany({
        where: {
          status: 'open',
          ...(f.municipalityId && { municipalityId: f.municipalityId }),
          ...(f.severity && { severity: f.severity }),
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.discoveredDocument.findMany({
        where: f.municipalityId ? { municipalityId: f.municipalityId } : {},
        select: {
          id: true, title: true, url: true, provider: true,
          validationStatus: true, discoveredAt: true, municipalityId: true,
        },
        orderBy: { discoveredAt: 'desc' },
        take: 10,
      }),
      prisma.changeEvent.findMany({
        where: f.municipalityId ? { municipalityId: f.municipalityId } : {},
        orderBy: { detectedAt: 'desc' },
        take: 10,
      }),
    ]);

    const totalContracted = contractsAgg._sum.currentValue
      ? Number(contractsAgg._sum.currentValue)
      : null;
    const totalPopulation = municipalities.reduce((acc, m) => acc + (m.population ?? 0), 0);
    const hasData =
      contractsAgg._count > 0 || procurementsCount > 0 || paymentsAgg._count > 0;

    return reply.send({
      generatedAt: new Date().toISOString(),
      filters: {
        state: f.state ?? null,
        municipalityId: f.municipalityId ?? null,
        from: f.from?.toISOString() ?? null,
        to: f.to?.toISOString() ?? null,
        source: f.source ?? null,
        severity: f.severity ?? null,
      },
      hasData,
      summary: {
        municipalities: municipalities.length,
        contracts: contractsAgg._count,
        totalContracted,
        procurements: procurementsCount,
        payments: paymentsAgg._count,
        totalPayments: paymentsAgg._sum.value ? Number(paymentsAgg._sum.value) : null,
        findings: findingsCount,
        population: totalPopulation > 0 ? totalPopulation : null,
        contractedPerCapita: perCapita(totalContracted, totalPopulation),
      },
      municipalities,
      recentContracts,
      recentProcurements,
      recentFindings,
      apis: {
        byStatus: Object.fromEntries(apiByStatus.map((s) => [s.status, s._count])),
        openIncidents,
      },
      alerts: prioritizeAlerts(openAlerts, 10),
      openAlertsCount: openAlerts.length,
      recentDocuments,
      recentChanges,
    });
  });
}
