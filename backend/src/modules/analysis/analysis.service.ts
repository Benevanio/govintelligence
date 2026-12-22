import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import {
  AiProvider,
  AiUnavailableError,
  buildAiMessages,
  ContextRecord,
  openAiCompatibleProvider,
  parseAiOutput,
} from './ai';
import {
  Anomaly,
  apiDegradationAnomalies,
  contractWithoutProcurementAnomalies,
  fiscalVariationAnomalies,
  payrollAnomalies,
  sanctionedSupplierAnomalies,
} from './anomalies';
import { buildAlertDigest, dispatchAlertWebhook } from './alerts';
import { buildReportMarkdown, ReportData, reportPeriod } from './reports';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const num = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v as never);

export function defaultAiProvider(): AiProvider {
  return openAiCompatibleProvider(env.ai);
}

// ------------------------------------------------------------- contexto IA

async function contractRecord(id: string): Promise<ContextRecord | null> {
  const c = await prisma.contract.findUnique({
    where: { id },
    include: { supplier: true, procurement: true, amendments: true },
  });
  if (!c) return null;
  return {
    ref: `contract:${c.id}`,
    type: 'contract',
    id: c.id,
    title: `Contrato ${c.contractNumber ?? c.id}`,
    sourceUrl: c.sourceUrl,
    publishedAt: iso(c.startDate),
    collectedAt: iso(c.collectedAt),
    text: JSON.stringify({
      contractNumber: c.contractNumber,
      organ: c.organ,
      object: c.object,
      initialValue: num(c.initialValue),
      currentValue: num(c.currentValue),
      municipalityReceives: c.isRevenue,
      startDate: iso(c.startDate),
      endDate: iso(c.endDate),
      status: c.status,
      supplier: c.supplier ? { name: c.supplier.name, document: c.supplier.document } : null,
      procurement: c.procurement
        ? { processNumber: c.procurement.processNumber, modality: c.procurement.modality, object: c.procurement.object }
        : null,
      amendments: c.amendments.map((a) => ({
        type: a.type,
        description: a.description,
        amendmentValue: num(a.amendmentValue),
        date: iso(a.date),
      })),
    }),
  };
}

async function documentRecord(id: string): Promise<ContextRecord | null> {
  const doc = await prisma.discoveredDocument.findUnique({
    where: { id },
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
  });
  if (!doc) return null;
  const version = doc.versions[0];
  return {
    ref: `document:${doc.id}`,
    type: 'document',
    id: doc.id,
    title: doc.title ?? doc.url,
    sourceUrl: doc.url,
    publishedAt: null,
    collectedAt: iso(doc.lastFetchedAt ?? doc.discoveredAt),
    text:
      version?.extractedText ??
      `Documento descoberto sem texto extraído (status ${doc.validationStatus}). Snippet: ${doc.snippet ?? 'sem snippet'}`,
  };
}

async function fiscalRecords(municipalityId: string, limit: number): Promise<ContextRecord[]> {
  const reports = await prisma.fiscalReport.findMany({
    where: { municipalityId },
    orderBy: [{ year: 'desc' }, { period: 'desc' }],
    take: 4,
    include: { entries: { take: 60 } },
  });
  return reports.slice(0, limit).map((r) => ({
    ref: `fiscal_report:${r.id}`,
    type: 'fiscal_report',
    id: r.id,
    title: `${r.type} ${r.year}/${r.period ?? 'anual'}${r.power ? ` poder ${r.power}` : ''}`,
    sourceUrl: r.sourceUrl,
    publishedAt: null,
    collectedAt: iso(r.collectedAt),
    text: JSON.stringify(
      r.entries.map((e) => ({
        annex: e.annex,
        accountCode: e.accountCode,
        account: e.account,
        column: e.column,
        value: num(e.value),
      }))
    ),
  }));
}

/** Recuperação full-text (mesma base do /api/search) para o Q&A. */
async function searchRecords(question: string, limit: number): Promise<ContextRecord[]> {
  type Hit = {
    type: string; id: string; title: string; snippet: string | null;
    sourceUrl: string | null; collectedAt: Date | null;
  };
  const groups = await Promise.all([
    prisma.$queryRaw<Hit[]>`
      SELECT 'contract' AS type, id, coalesce(object, "contractNumber", 'Contrato') AS title,
             organ AS snippet, "sourceUrl" AS "sourceUrl", "collectedAt" AS "collectedAt"
      FROM contracts
      WHERE search_vector @@ websearch_to_tsquery('portuguese', ${question})
      ORDER BY ts_rank(search_vector, websearch_to_tsquery('portuguese', ${question})) DESC
      LIMIT ${limit}`,
    prisma.$queryRaw<Hit[]>`
      SELECT 'procurement' AS type, id, coalesce(object, "processNumber", 'Licitação') AS title,
             organ AS snippet, "sourceUrl" AS "sourceUrl", "collectedAt" AS "collectedAt"
      FROM procurements
      WHERE search_vector @@ websearch_to_tsquery('portuguese', ${question})
      ORDER BY ts_rank(search_vector, websearch_to_tsquery('portuguese', ${question})) DESC
      LIMIT ${limit}`,
    prisma.$queryRaw<Hit[]>`
      SELECT 'document' AS type, id, coalesce(title, url) AS title,
             snippet, url AS "sourceUrl", "discoveredAt" AS "collectedAt"
      FROM discovered_documents
      WHERE search_vector @@ websearch_to_tsquery('portuguese', ${question})
      ORDER BY ts_rank(search_vector, websearch_to_tsquery('portuguese', ${question})) DESC
      LIMIT ${limit}`,
  ]);
  return groups.flat().slice(0, limit).map((h) => ({
    ref: `${h.type}:${h.id}`,
    type: h.type,
    id: h.id,
    title: h.title,
    sourceUrl: h.sourceUrl,
    publishedAt: null,
    collectedAt: iso(h.collectedAt),
    text: h.snippet ?? h.title,
  }));
}

async function municipalityContext(municipalityId: string, limit: number): Promise<ContextRecord[]> {
  const [contracts, procurements, fiscal, changes, links] = await Promise.all([
    prisma.contract.findMany({
      where: { municipalityId },
      orderBy: { collectedAt: 'desc' },
      take: 10,
      include: { supplier: { select: { name: true, document: true } } },
    }),
    prisma.procurement.findMany({
      where: { municipalityId },
      orderBy: { collectedAt: 'desc' },
      take: 10,
    }),
    fiscalRecords(municipalityId, 4),
    prisma.changeEvent.findMany({
      where: { municipalityId },
      orderBy: { detectedAt: 'desc' },
      take: 10,
    }),
    prisma.entityLink.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
  ]);
  const records: ContextRecord[] = [
    ...contracts.map((c) => ({
      ref: `contract:${c.id}`,
      type: 'contract',
      id: c.id,
      title: `Contrato ${c.contractNumber ?? c.id}`,
      sourceUrl: c.sourceUrl,
      publishedAt: iso(c.startDate),
      collectedAt: iso(c.collectedAt),
      text: JSON.stringify({
        object: c.object, organ: c.organ, currentValue: num(c.currentValue),
        status: c.status, supplier: c.supplier, municipalityReceives: c.isRevenue,
      }),
    })),
    ...procurements.map((p) => ({
      ref: `procurement:${p.id}`,
      type: 'procurement',
      id: p.id,
      title: `Licitação ${p.processNumber ?? p.id}`,
      sourceUrl: p.sourceUrl,
      publishedAt: iso(p.publicationDate),
      collectedAt: iso(p.collectedAt),
      text: JSON.stringify({
        object: p.object, modality: p.modality, status: p.status,
        estimatedValue: num(p.estimatedValue), awardedValue: num(p.awardedValue),
        municipalityReceives: p.isRevenue,
      }),
    })),
    ...fiscal,
    ...changes.map((e) => ({
      ref: `change_event:${e.id}`,
      type: 'change_event',
      id: e.id,
      title: `Mudança em ${e.entityType}.${e.field}`,
      sourceUrl: null,
      publishedAt: null,
      collectedAt: iso(e.detectedAt),
      text: JSON.stringify({ field: e.field, oldValue: e.oldValue, newValue: e.newValue, source: e.source }),
    })),
    ...links.map((l) => ({
      ref: `entity_link:${l.id}`,
      type: 'entity_link',
      id: l.id,
      title: `Correlação ${l.relation}`,
      sourceUrl: null,
      publishedAt: null,
      collectedAt: iso(l.createdAt),
      text: JSON.stringify({
        from: `${l.fromType}:${l.fromId}`, to: `${l.toType}:${l.toId}`,
        relation: l.relation, confidence: l.confidence, method: l.method, evidence: l.evidence,
      }),
    })),
  ];
  return records.slice(0, limit);
}

export interface RunAiInput {
  kind: 'summarize' | 'explain_variation' | 'qa' | 'executive_report';
  entityType?: string;
  entityId?: string;
  municipalityId?: string;
  question?: string;
  createdById?: string;
  provider?: AiProvider;
}

export async function runAiAnalysis(input: RunAiInput) {
  const provider = input.provider ?? defaultAiProvider();
  const availability = provider.available();
  if (!availability.ok) throw new AiUnavailableError(availability.reason!);

  const limit = env.ai.maxContextRecords;
  let records: ContextRecord[] = [];
  let task = '';

  if (input.kind === 'summarize') {
    task = 'Resuma o registro, separando fato, inferência e hipótese.';
    const record =
      input.entityType === 'contract'
        ? await contractRecord(input.entityId!)
        : input.entityType === 'document'
          ? await documentRecord(input.entityId!)
          : null;
    if (!record) throw Object.assign(new Error('Registro não encontrado'), { statusCode: 404 });
    records = [record];
  } else if (input.kind === 'explain_variation') {
    task = 'Explique a variação observada nos registros, sem inventar causa não sustentada.';
    if (input.entityType === 'contract') {
      const record = await contractRecord(input.entityId!);
      if (!record) throw Object.assign(new Error('Contrato não encontrado'), { statusCode: 404 });
      const changes = await prisma.changeEvent.findMany({
        where: { entityType: 'contract', entityId: input.entityId },
        orderBy: { detectedAt: 'desc' },
        take: 10,
      });
      records = [
        record,
        ...changes.map((e) => ({
          ref: `change_event:${e.id}`,
          type: 'change_event',
          id: e.id,
          title: `Mudança em contract.${e.field}`,
          sourceUrl: null,
          publishedAt: null,
          collectedAt: iso(e.detectedAt),
          text: JSON.stringify({ field: e.field, oldValue: e.oldValue, newValue: e.newValue }),
        })),
      ];
    } else {
      if (!input.municipalityId) {
        throw Object.assign(new Error('explain_variation fiscal exige municipalityId'), { statusCode: 400 });
      }
      records = await fiscalRecords(input.municipalityId, limit);
    }
  } else if (input.kind === 'qa') {
    task = 'Responda à pergunta usando somente os registros recuperados.';
    records = await searchRecords(input.question!, limit);
  } else {
    task = 'Produza relatório executivo do município/período com base nos registros.';
    if (!input.municipalityId) {
      throw Object.assign(new Error('executive_report exige municipalityId'), { statusCode: 400 });
    }
    records = await municipalityContext(input.municipalityId, limit);
  }

  if (records.length === 0) {
    // Sem contexto coletado, não há o que a IA possa afirmar com citação.
    throw Object.assign(
      new Error('Nenhum registro coletado sustenta esta análise; nada foi gerado.'),
      { statusCode: 422, code: 'NO_CONTEXT' }
    );
  }

  const completion = await provider.complete(
    buildAiMessages(task, input.question ?? '', records)
  );
  const output = parseAiOutput(completion.content, records);
  const citations = output.claims.flatMap((c) => c.citations);

  const saved = await prisma.aiAnalysis.create({
    data: {
      kind: input.kind,
      municipalityId: input.municipalityId ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      question: input.question ?? null,
      inputSummary: {
        task,
        contextRefs: records.map((r) => r.ref),
        contextCount: records.length,
      },
      output: { summary: output.summary, claims: output.claims } as never,
      citations: citations as never,
      droppedClaims: output.droppedClaims,
      model: completion.model,
      provider: provider.name,
      promptTokens: completion.promptTokens ?? null,
      completionTokens: completion.completionTokens ?? null,
      createdById: input.createdById ?? null,
    },
  });
  return saved;
}

// --------------------------------------------------------------- anomalias

export async function runAnomalyDetection(municipalityId?: string) {
  const where = municipalityId ? { municipalityId } : {};
  const [fiscalEntries, contracts, payroll, links, checks] = await Promise.all([
    prisma.fiscalEntry.findMany({
      where: municipalityId ? { report: { municipalityId } } : {},
      include: { report: { select: { municipalityId: true, type: true, year: true, period: true } } },
      take: 20000,
    }),
    prisma.contract.findMany({
      where,
      include: { supplier: { select: { name: true, document: true } } },
      take: 10000,
    }),
    prisma.payrollEntry.findMany({ where, take: 20000 }),
    prisma.entityLink.findMany({
      where: { relation: 'contract_procurement' },
      select: { fromType: true, fromId: true, toType: true, toId: true },
      take: 20000,
    }),
    prisma.apiHealthCheck.findMany({
      orderBy: { checkedAt: 'desc' },
      take: 2000,
      include: { apiCatalogEntry: { select: { name: true } } },
    }),
  ]);
  const sanctions = await prisma.supplierSanction.findMany({
    where: {
      document: { in: [...new Set(contracts.map((c) => c.supplier?.document?.replace(/\D/g, '')).filter((d): d is string => !!d))] },
    },
  });

  const linkedContractIds = new Set<string>();
  for (const l of links) {
    if (l.fromType === 'contract') linkedContractIds.add(l.fromId);
    if (l.toType === 'contract') linkedContractIds.add(l.toId);
  }

  const anomalies: Anomaly[] = [
    ...fiscalVariationAnomalies(
      fiscalEntries.map((e) => ({
        municipalityId: e.report.municipalityId,
        reportType: e.report.type,
        accountCode: e.accountCode,
        account: e.account,
        column: e.column,
        year: e.report.year,
        period: e.report.period,
        value: num(e.value),
      })),
      env.anomalies.fiscalVariationPct
    ),
    ...contractWithoutProcurementAnomalies(
      contracts.map((c) => ({
        id: c.id,
        municipalityId: c.municipalityId,
        contractNumber: c.contractNumber,
        procurementId: c.procurementId,
        currentValue: num(c.currentValue),
        sourceUrl: c.sourceUrl,
      })),
      linkedContractIds
    ),
    ...sanctionedSupplierAnomalies(
      contracts.map((c) => ({
        id: c.id,
        municipalityId: c.municipalityId,
        supplierDocument: c.supplier?.document ?? null,
        supplierName: c.supplier?.name ?? null,
        startDate: c.startDate,
        currentValue: num(c.currentValue),
      })),
      sanctions
    ),
    ...payrollAnomalies(
      payroll.map((p) => ({
        id: p.id,
        municipalityId: p.municipalityId,
        publicServantId: p.publicServantId,
        year: p.year,
        month: p.month,
        role: p.role,
        grossAmount: num(p.grossAmount),
      })),
      {
        ceilingBrl: env.anomalies.payrollCeilingBrl,
        variationPct: env.anomalies.payrollVariationPct,
      }
    ),
    ...apiDegradationAnomalies(
      checks.map((c) => ({
        apiCatalogEntryId: c.apiCatalogEntryId,
        apiName: c.apiCatalogEntry.name,
        ok: c.ok,
        latencyMs: c.latencyMs,
        checkedAt: c.checkedAt,
      })),
      { latencyMs: env.anomalies.apiLatencyMs, errorRatePct: env.anomalies.apiErrorRatePct }
    ),
  ];

  const contractMunicipality = new Map(contracts.map((c) => [c.id, c.municipalityId]));
  const payrollMunicipality = new Map(payroll.map((p) => [p.id, p.municipalityId]));
  const servantMunicipality = new Map(
    payroll.filter((p) => p.publicServantId).map((p) => [p.publicServantId!, p.municipalityId])
  );

  let findingsCreated = 0;
  let alertsCreated = 0;
  for (const anomaly of anomalies) {
    const ownerMunicipalityId =
      anomaly.entityType === 'municipality'
        ? anomaly.entityId
        : anomaly.entityType === 'contract'
          ? contractMunicipality.get(anomaly.entityId)
          : anomaly.entityType === 'payroll_entry'
            ? payrollMunicipality.get(anomaly.entityId)
            : anomaly.entityType === 'public_servant'
              ? servantMunicipality.get(anomaly.entityId)
              : municipalityId;

    if (ownerMunicipalityId) {
      const existing = await prisma.analysisFinding.findFirst({
        where: { municipalityId: ownerMunicipalityId, rule: anomaly.rule, title: anomaly.title },
      });
      if (!existing) {
        await prisma.analysisFinding.create({
          data: {
            municipalityId: ownerMunicipalityId,
            type: anomaly.type,
            severity: anomaly.severity,
            title: anomaly.title,
            description: anomaly.description,
            rule: anomaly.rule,
            evidence: anomaly.evidence as never,
            collectedAt: new Date(),
          },
        });
        findingsCreated++;
      }
    }

    const alert = await prisma.alert.upsert({
      where: { dedupeKey: anomaly.dedupeKey },
      update: {},
      create: {
        type: `anomaly_${anomaly.type}`,
        severity:
          anomaly.severity === 'high_relevance'
            ? 'critical'
            : anomaly.severity === 'informative'
              ? 'info'
              : 'warning',
        title: anomaly.title,
        message: anomaly.description,
        dedupeKey: anomaly.dedupeKey,
        entityType: anomaly.entityType,
        entityId: anomaly.entityId,
        municipalityId: ownerMunicipalityId ?? null,
        metadata: { rule: anomaly.rule, evidence: anomaly.evidence } as never,
      },
    });
    if (Date.now() - alert.createdAt.getTime() < 5000) alertsCreated++;
  }

  return { anomalies: anomalies.length, findingsCreated, alertsCreated, items: anomalies };
}

// ---------------------------------------------------------------- relatórios

export async function generateReport(input: {
  kind: 'daily' | 'weekly';
  municipalityId?: string;
  generatedBy?: 'manual' | 'schedule';
  now?: Date;
}) {
  const { periodStart, periodEnd } = reportPeriod(input.kind, input.now ?? new Date());
  const where = input.municipalityId ? { municipalityId: input.municipalityId } : {};
  const since = { gte: periodStart, lte: periodEnd };

  const [municipality, contracts, procurements, changes, alerts, apis, documents, findings] =
    await Promise.all([
      input.municipalityId
        ? prisma.municipality.findUnique({ where: { id: input.municipalityId } })
        : Promise.resolve(null),
      prisma.contract.findMany({ where: { ...where, createdAt: since }, take: 200 }),
      prisma.procurement.findMany({ where: { ...where, createdAt: since }, take: 200 }),
      prisma.changeEvent.findMany({ where: { ...where, detectedAt: since }, take: 200 }),
      prisma.alert.findMany({
        where: { status: 'open', ...(input.municipalityId ? { municipalityId: input.municipalityId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
      prisma.apiCatalogEntry.findMany({ where: { status: { in: ['down', 'degraded'] } } }),
      prisma.discoveredDocument.findMany({
        where: {
          discoveredAt: since,
          ...(input.municipalityId ? { municipalityId: input.municipalityId } : {}),
        },
        take: 200,
      }),
      prisma.analysisFinding.findMany({
        where: { ...where, dismissed: false, createdAt: since },
        take: 200,
      }),
    ]);

  const data: ReportData = {
    kind: input.kind,
    periodStart: periodStart.toISOString(),
    periodEnd: periodEnd.toISOString(),
    municipality: municipality
      ? { id: municipality.id, city: municipality.city, state: municipality.state }
      : null,
    newContracts: contracts.map((c) => ({
      id: c.id, contractNumber: c.contractNumber, object: c.object,
      currentValue: num(c.currentValue), sourceUrl: c.sourceUrl,
    })),
    newProcurements: procurements.map((p) => ({
      id: p.id, processNumber: p.processNumber, object: p.object,
      status: p.status, sourceUrl: p.sourceUrl,
    })),
    changeEvents: changes.map((e) => ({
      entityType: e.entityType, field: e.field, oldValue: e.oldValue,
      newValue: e.newValue, detectedAt: e.detectedAt.toISOString(),
    })),
    openAlerts: alerts.map((a) => ({
      severity: a.severity, type: a.type, title: a.title, createdAt: a.createdAt.toISOString(),
    })),
    apisDown: apis.map((a) => ({
      name: a.name, status: a.status, lastCheckedAt: iso(a.lastCheckedAt),
    })),
    discoveredDocuments: documents.map((d) => ({
      title: d.title, url: d.url, discoveredAt: d.discoveredAt.toISOString(),
    })),
    findings: findings.map((f) => ({ severity: f.severity, rule: f.rule, title: f.title })),
  };

  const markdown = buildReportMarkdown(data);
  return prisma.report.create({
    data: {
      kind: input.kind,
      municipalityId: input.municipalityId ?? null,
      periodStart,
      periodEnd,
      title: markdown.split('\n')[0].replace(/^# /, ''),
      markdown,
      data: data as never,
      generatedBy: input.generatedBy ?? 'manual',
    },
  });
}

// -------------------------------------------------------------------- digest

export async function alertDigest(municipalityId?: string) {
  const alerts = await prisma.alert.findMany({
    where: { status: 'open', ...(municipalityId ? { municipalityId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: 1000,
  });
  return buildAlertDigest(alerts, { webhookConfigured: !!env.alerts.webhookUrl });
}

export async function dispatchDigest(municipalityId?: string) {
  const digest = await alertDigest(municipalityId);
  const result = await dispatchAlertWebhook(
    {
      url: env.alerts.webhookUrl,
      secret: env.alerts.webhookSecret,
      timeoutMs: env.alerts.webhookTimeoutMs,
    },
    digest
  );
  return { digest, dispatch: result };
}
