import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import { recordChangeEvents } from '../change-events/change-events';
import {
  documentUrlHash,
  fetchDiscoveredDocument,
  normalizeDocumentUrl,
  type DiscoveredResult,
} from './osint';
import { correlate, HIGH_CONFIDENCE, type CorrelationLink } from './correlation';

/** Alerta interno deduplicado (mesmo padrão do monitoramento de APIs). */
export async function createIntelligenceAlert(data: {
  type: string;
  severity: string;
  title: string;
  message: string;
  dedupeKey: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await prisma.alert.upsert({
    where: { dedupeKey: data.dedupeKey },
    update: {},
    create: { ...data, metadata: data.metadata as never },
  });
}

export async function ingestDiscoveredResults(args: {
  results: DiscoveredResult[];
  provider: string;
  osintQueryId?: string;
  municipalityId?: string;
}): Promise<{ created: number; duplicates: number }> {
  let created = 0;
  let duplicates = 0;
  for (const result of args.results) {
    const url = normalizeDocumentUrl(result.url);
    const urlHash = documentUrlHash(result.url);
    const existing = await prisma.discoveredDocument.findUnique({ where: { urlHash } });
    if (existing) {
      duplicates++;
      continue;
    }
    const doc = await prisma.discoveredDocument.create({
      data: {
        url,
        urlHash,
        title: result.title?.slice(0, 500),
        snippet: result.snippet?.slice(0, 2000),
        provider: args.provider,
        osintQueryId: args.osintQueryId,
        municipalityId: args.municipalityId,
      },
    });
    created++;
    await createIntelligenceAlert({
      type: 'document_discovered',
      severity: 'info',
      title: 'Novo documento público descoberto',
      message: `${doc.title ?? doc.url} (${args.provider})`,
      dedupeKey: `document_discovered:${doc.id}`,
      metadata: { documentId: doc.id, url: doc.url, provider: args.provider },
    });
  }
  return { created, duplicates };
}

/**
 * Busca o conteúdo de um documento descoberto (anti-SSRF + robots) e grava
 * nova versão se o hash mudou; divergência gera ChangeEvent.
 */
export async function fetchAndVersionDocument(documentId: string) {
  const doc = await prisma.discoveredDocument.findUnique({ where: { id: documentId } });
  if (!doc) throw Object.assign(new Error('Documento não encontrado'), { statusCode: 404 });
  try {
    const fetched = await fetchDiscoveredDocument(doc.url, {
      userAgent: env.portal.userAgent,
      maxBytes: env.osint.fetchMaxBytes,
      timeoutMs: env.osint.fetchTimeoutMs,
    });
    const same = await prisma.documentVersion.findUnique({
      where: { documentId_contentHash: { documentId, contentHash: fetched.contentHash } },
    });
    await prisma.discoveredDocument.update({
      where: { id: documentId },
      data: {
        validationStatus: 'validated',
        contentHash: fetched.contentHash,
        lastFetchedAt: new Date(),
      },
    });
    if (same) return { document: doc, version: same, changed: false };
    const last = await prisma.documentVersion.findFirst({
      where: { documentId },
      orderBy: { version: 'desc' },
    });
    const version = await prisma.documentVersion.create({
      data: {
        documentId,
        version: (last?.version ?? 0) + 1,
        contentHash: fetched.contentHash,
        contentType: fetched.contentType,
        byteSize: fetched.bytes.length,
        extractedText: fetched.extractedText,
        sourceUrl: fetched.finalUrl,
      },
    });
    if (last) {
      await recordChangeEvents({
        municipalityId: doc.municipalityId ?? undefined,
        entityType: 'discovered_document',
        entityId: documentId,
        externalId: doc.url,
        source: 'osint_fetch',
        changes: [
          { field: 'contentHash', oldValue: last.contentHash, newValue: fetched.contentHash },
          { field: 'version', oldValue: last.version, newValue: version.version },
        ],
      });
    }
    return { document: doc, version, changed: true };
  } catch (err) {
    const code = (err as { code?: string }).code;
    await prisma.discoveredDocument.update({
      where: { id: documentId },
      data: {
        validationStatus: code === 'ROBOTS_BLOCKED' ? 'robots_blocked' : 'fetch_error',
        lastFetchedAt: new Date(),
        metadata: { lastFetchError: err instanceof Error ? err.message : String(err) } as never,
      },
    });
    throw err;
  }
}

function toNumber(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === 'object' && 'toNumber' in (value as Record<string, unknown>)) {
    return (value as { toNumber: () => number }).toNumber();
  }
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
}

/**
 * Recalcula vínculos. Com município, trabalha só no escopo dele: a leitura
 * global tem teto e deixaria municípios de fora conforme a base cresce.
 */
export async function recalculateCorrelations(
  municipalityId?: string
): Promise<{ links: number; created: number }> {
  const scope = municipalityId ? { municipalityId } : {};
  const [contracts, procurements, suppliers, payments, documents, municipalities] =
    await Promise.all([
      prisma.contract.findMany({ where: scope, take: 5000 }),
      prisma.procurement.findMany({ where: scope, take: 5000 }),
      prisma.supplier.findMany({
        where: municipalityId
          ? { OR: [{ contracts: { some: scope } }, { payments: { some: scope } }] }
          : {},
        take: 5000,
      }),
      prisma.payment.findMany({ where: scope, take: 5000 }),
      prisma.discoveredDocument.findMany({ where: scope, take: 5000 }),
      prisma.municipality.findMany({ where: municipalityId ? { id: municipalityId } : {}, take: 1000 }),
    ]);

  const sanctions = await prisma.supplierSanction.findMany({
    where: { document: { in: suppliers.map((s) => s.document?.replace(/\D/g, '')).filter((d): d is string => !!d) } },
  });

  const links: CorrelationLink[] = correlate({
    contracts: contracts.map((c) => ({
      id: c.id,
      procurementId: c.procurementId,
      supplierId: c.supplierId,
      externalId: c.externalId,
      contractNumber: c.contractNumber,
      currentValue: toNumber(c.currentValue),
      rawData: c.rawData,
    })),
    procurements: procurements.map((p) => ({
      id: p.id,
      externalId: p.externalId,
      processNumber: p.processNumber,
      awardedValue: toNumber(p.awardedValue),
    })),
    suppliers: suppliers.map((s) => ({ id: s.id, document: s.document })),
    payments: payments.map((p) => ({
      id: p.id,
      contractId: p.contractId,
      supplierId: p.supplierId,
      empenho: p.empenho,
    })),
    sanctions: sanctions.map((s) => ({ id: s.id, registry: s.registry, document: s.document })),
    documents: documents.map((d) => ({
      id: d.id,
      url: d.url,
      title: d.title,
      snippet: d.snippet,
      municipalityId: d.municipalityId,
    })),
    municipalities: municipalities.map((m) => ({
      id: m.id,
      city: m.city,
      cnpj: m.cnpj,
      transparencyPortalUrl: m.transparencyPortalUrl,
    })),
  });

  let created = 0;
  for (const link of links) {
    const existing = await prisma.entityLink.findUnique({
      where: {
        fromType_fromId_toType_toId_relation: {
          fromType: link.fromType,
          fromId: link.fromId,
          toType: link.toType,
          toId: link.toId,
          relation: link.relation,
        },
      },
    });
    if (existing) {
      await prisma.entityLink.update({
        where: { id: existing.id },
        data: { confidence: link.confidence, method: link.method, evidence: link.evidence as never },
      });
      continue;
    }
    const saved = await prisma.entityLink.create({
      data: { ...link, evidence: link.evidence as never },
    });
    created++;
    if (link.relation === 'value_divergence') {
      await createIntelligenceAlert({
        type: 'source_divergence',
        severity: 'warning',
        title: 'Divergência de valor entre fontes',
        message: 'Valor do contrato diverge do valor adjudicado da licitação. Evidência para análise humana, não classificação de irregularidade.',
        dedupeKey: `source_divergence:${saved.id}`,
        metadata: { linkId: saved.id, evidence: link.evidence },
      });
    } else if (link.confidence >= HIGH_CONFIDENCE && link.relation === 'supplier_sanction') {
      await createIntelligenceAlert({
        type: 'high_confidence_correlation',
        severity: 'warning',
        title: 'Fornecedor correlacionado a sanção CEIS/CNEP',
        message: 'Vínculo de alta confiança por documento entre fornecedor coletado e sanção importada de fonte oficial.',
        dedupeKey: `high_confidence_correlation:${saved.id}`,
        metadata: { linkId: saved.id, evidence: link.evidence },
      });
    }
  }
  return { links: links.length, created };
}
