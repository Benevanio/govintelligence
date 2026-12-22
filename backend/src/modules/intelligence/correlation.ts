/**
 * Motor de correlação determinístico (Fase 3).
 *
 * Regras puras sobre registros já coletados; cada vínculo carrega método,
 * confiança 0-1 e evidências. Divergência de valor entre fontes é
 * registrada como evidência para análise humana — nunca como acusação.
 */

export interface CorrelationLink {
  fromType: string;
  fromId: string;
  toType: string;
  toId: string;
  relation: string;
  confidence: number;
  method: string;
  evidence: Record<string, unknown>;
}

export const HIGH_CONFIDENCE = 0.9;

export function onlyDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export interface ContractLike {
  id: string;
  procurementId: string | null;
  supplierId: string | null;
  externalId: string | null;
  contractNumber: string | null;
  currentValue: number | null;
  rawData: unknown;
}
export interface ProcurementLike {
  id: string;
  externalId: string | null;
  processNumber: string | null;
  awardedValue: number | null;
}
export interface SupplierLike {
  id: string;
  document: string | null;
}
export interface PaymentLike {
  id: string;
  contractId: string | null;
  supplierId: string | null;
  empenho: string | null;
}
export interface SanctionLike {
  id: string;
  registry: string;
  document: string;
}
export interface DocumentLike {
  id: string;
  url: string;
  title: string | null;
  snippet: string | null;
  municipalityId: string | null;
}
export interface MunicipalityLike {
  id: string;
  city: string;
  cnpj: string | null;
  transparencyPortalUrl: string | null;
}

/** Extrai numeroControlePNCP de externalId/rawData quando presente. */
export function pncpControlNumber(externalId: string | null, rawData: unknown): string | null {
  if (externalId?.startsWith('PNCP:')) return externalId.slice(5);
  if (rawData && typeof rawData === 'object') {
    const raw = rawData as Record<string, unknown>;
    for (const key of ['numeroControlePNCP', 'numeroControlePncp', 'numeroControlePNCPCompra']) {
      if (typeof raw[key] === 'string') return raw[key] as string;
    }
  }
  return null;
}

/** Número de controle da compra que originou o contrato (não o do contrato). */
export function pncpPurchaseControlNumber(rawData: unknown): string | null {
  if (!rawData || typeof rawData !== 'object') return null;
  const raw = rawData as Record<string, unknown>;
  const value = raw.numeroControlePncpCompra ?? raw.numeroControlePNCPCompra;
  return typeof value === 'string' && value ? value : null;
}

export function correlate(input: {
  contracts: ContractLike[];
  procurements: ProcurementLike[];
  suppliers: SupplierLike[];
  payments: PaymentLike[];
  sanctions: SanctionLike[];
  documents: DocumentLike[];
  municipalities: MunicipalityLike[];
}): CorrelationLink[] {
  const links: CorrelationLink[] = [];
  const seen = new Set<string>();
  const push = (link: CorrelationLink) => {
    const key = `${link.fromType}:${link.fromId}->${link.toType}:${link.toId}:${link.relation}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ ...link, confidence: Math.min(1, Math.max(0, link.confidence)) });
  };

  const procurementByControl = new Map<string, ProcurementLike>();
  const procurementByProcess = new Map<string, ProcurementLike>();
  for (const p of input.procurements) {
    const control = pncpControlNumber(p.externalId, null);
    if (control) procurementByControl.set(control, p);
    if (p.processNumber) procurementByProcess.set(p.processNumber.trim().toLowerCase(), p);
  }
  const supplierById = new Map(input.suppliers.map((s) => [s.id, s]));

  for (const contract of input.contracts) {
    // contrato ↔ licitação: FK direta (1.0) > numeroControlePNCP (0.98) > processo (0.8)
    let procurement: ProcurementLike | undefined;
    if (contract.procurementId) {
      procurement = input.procurements.find((p) => p.id === contract.procurementId);
      if (procurement) {
        push({
          fromType: 'contract', fromId: contract.id, toType: 'procurement', toId: procurement.id,
          relation: 'contract_procurement', confidence: 1, method: 'fk',
          evidence: { procurementId: contract.procurementId },
        });
      }
    }
    if (!procurement) {
      const control =
        pncpPurchaseControlNumber(contract.rawData) ??
        pncpControlNumber(contract.externalId, contract.rawData);
      const byControl = control ? procurementByControl.get(control) : undefined;
      if (byControl) {
        procurement = byControl;
        push({
          fromType: 'contract', fromId: contract.id, toType: 'procurement', toId: byControl.id,
          relation: 'contract_procurement', confidence: 0.98, method: 'numeroControlePNCP',
          evidence: { numeroControlePNCP: control },
        });
      }
    }
    // Divergência de valor contrato × licitação adjudicada (evidência, não acusação).
    if (
      procurement &&
      contract.currentValue != null &&
      procurement.awardedValue != null &&
      procurement.awardedValue > 0
    ) {
      const ratio = Math.abs(contract.currentValue - procurement.awardedValue) / procurement.awardedValue;
      if (ratio > 0.2) {
        push({
          fromType: 'contract', fromId: contract.id, toType: 'procurement', toId: procurement.id,
          relation: 'value_divergence', confidence: 0.7, method: 'value_comparison',
          evidence: {
            contractValue: contract.currentValue,
            awardedValue: procurement.awardedValue,
            divergenceRatio: Number(ratio.toFixed(4)),
            note: 'Divergência entre fontes para análise humana; não é classificação de irregularidade.',
          },
        });
      }
    }
    // contrato ↔ fornecedor
    if (contract.supplierId && supplierById.has(contract.supplierId)) {
      push({
        fromType: 'contract', fromId: contract.id, toType: 'supplier', toId: contract.supplierId,
        relation: 'contract_supplier', confidence: 1, method: 'fk',
        evidence: { supplierDocument: supplierById.get(contract.supplierId)?.document ?? null },
      });
    }
  }

  // pagamento ↔ contrato
  for (const payment of input.payments) {
    if (payment.contractId) {
      push({
        fromType: 'payment', fromId: payment.id, toType: 'contract', toId: payment.contractId,
        relation: 'payment_contract', confidence: 1, method: 'fk',
        evidence: { empenho: payment.empenho },
      });
    }
  }

  // fornecedor ↔ sanção CEIS/CNEP por documento (só dado importado/coletado)
  const sanctionByDocument = new Map<string, SanctionLike[]>();
  for (const s of input.sanctions) {
    const doc = onlyDigits(s.document);
    if (!doc) continue;
    sanctionByDocument.set(doc, [...(sanctionByDocument.get(doc) ?? []), s]);
  }
  for (const supplier of input.suppliers) {
    const doc = onlyDigits(supplier.document);
    if (!doc) continue;
    for (const sanction of sanctionByDocument.get(doc) ?? []) {
      push({
        fromType: 'supplier', fromId: supplier.id, toType: 'sanction', toId: sanction.id,
        relation: 'supplier_sanction', confidence: 0.99, method: 'document_match',
        evidence: { registry: sanction.registry, document: supplier.document },
      });
    }
  }

  // documento descoberto ↔ município: domínio oficial ou CNPJ citado
  for (const doc of input.documents) {
    let host = '';
    try {
      host = new URL(doc.url).hostname.toLowerCase();
    } catch {
      continue;
    }
    for (const municipality of input.municipalities) {
      if (doc.municipalityId === municipality.id) {
        push({
          fromType: 'document', fromId: doc.id, toType: 'municipality', toId: municipality.id,
          relation: 'document_municipality', confidence: 0.95, method: 'declared',
          evidence: { url: doc.url },
        });
        continue;
      }
      let portalHost = '';
      try {
        portalHost = municipality.transparencyPortalUrl
          ? new URL(municipality.transparencyPortalUrl).hostname.toLowerCase()
          : '';
      } catch { /* portal inválido não correlaciona */ }
      if (portalHost && (host === portalHost || host.endsWith(`.${portalHost}`))) {
        push({
          fromType: 'document', fromId: doc.id, toType: 'municipality', toId: municipality.id,
          relation: 'document_municipality', confidence: 0.9, method: 'official_domain',
          evidence: { host, portalHost },
        });
        continue;
      }
      const cnpj = onlyDigits(municipality.cnpj);
      const text = `${doc.title ?? ''} ${doc.snippet ?? ''}`;
      if (cnpj.length === 14 && onlyDigits(text).includes(cnpj)) {
        push({
          fromType: 'document', fromId: doc.id, toType: 'municipality', toId: municipality.id,
          relation: 'document_municipality', confidence: 0.85, method: 'cnpj_cited',
          evidence: { cnpj: municipality.cnpj },
        });
      }
    }
  }

  return links;
}
