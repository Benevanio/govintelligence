/**
 * Anomalias determinísticas da Fase 4 — complementam o analyzer R01–R10
 * existente (concentração, aditivos, dispensas...) sem duplicá-lo.
 *
 * Regras puras sobre dados já coletados; cada achado carrega evidências e
 * linguagem de "merece análise humana". Nenhuma regra classifica algo como
 * corrupção ou fraude.
 */

export interface Anomaly {
  rule: string; // A01..A06
  type: string;
  severity: 'informative' | 'attention' | 'requires_analysis' | 'high_relevance';
  title: string;
  description: string;
  entityType: string;
  entityId: string;
  evidence: Record<string, unknown>;
  dedupeKey: string;
}

const ANALYZE = 'Merece análise humana com os documentos de origem; não é classificação de irregularidade.';

function pctChange(previous: number, current: number): number | null {
  if (!Number.isFinite(previous) || !Number.isFinite(current) || previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

/** A01 — variação brusca de conta fiscal entre períodos consecutivos. */
export function fiscalVariationAnomalies(
  entries: {
    municipalityId: string;
    reportType: string;
    accountCode: string | null;
    account: string | null;
    column: string | null;
    year: number;
    period: number | null;
    value: number | null;
  }[],
  thresholdPct: number
): Anomaly[] {
  const groups = new Map<string, typeof entries>();
  for (const e of entries) {
    if (e.value === null || !e.accountCode) continue;
    const key = [e.municipalityId, e.reportType, e.accountCode, e.column ?? ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const out: Anomaly[] = [];
  for (const group of groups.values()) {
    const sorted = [...group].sort(
      (a, b) => a.year - b.year || (a.period ?? 0) - (b.period ?? 0)
    );
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const change = pctChange(prev.value!, cur.value!);
      if (change === null || Math.abs(change) < thresholdPct) continue;
      out.push({
        rule: 'A01',
        type: 'fiscal_variation',
        severity: Math.abs(change) >= thresholdPct * 2 ? 'requires_analysis' : 'attention',
        title: `Variação fiscal brusca: ${cur.account ?? cur.accountCode}`,
        description: `Conta ${cur.accountCode} (${cur.reportType}) variou ${change.toFixed(1)}% entre ${prev.year}/${prev.period ?? '-'} e ${cur.year}/${cur.period ?? '-'} (de ${prev.value} para ${cur.value}). ${ANALYZE}`,
        entityType: 'municipality',
        entityId: cur.municipalityId,
        evidence: {
          accountCode: cur.accountCode,
          account: cur.account,
          column: cur.column,
          previous: { year: prev.year, period: prev.period, value: prev.value },
          current: { year: cur.year, period: cur.period, value: cur.value },
          changePct: Number(change.toFixed(2)),
          thresholdPct,
        },
        dedupeKey: `anomaly:A01:${cur.municipalityId}:${cur.reportType}:${cur.accountCode}:${cur.column ?? ''}:${cur.year}:${cur.period ?? ''}`,
      });
    }
  }
  return out;
}

/** A02 — contrato sem licitação correlacionada (sem FK e sem link). */
export function contractWithoutProcurementAnomalies(
  contracts: {
    id: string;
    municipalityId: string;
    contractNumber: string | null;
    procurementId: string | null;
    currentValue: number | null;
    sourceUrl: string | null;
  }[],
  linkedContractIds: Set<string>
): Anomaly[] {
  return contracts
    .filter((c) => !c.procurementId && !linkedContractIds.has(c.id))
    .map((c) => ({
      rule: 'A02',
      type: 'contract_without_procurement',
      severity: 'attention' as const,
      title: `Contrato sem licitação correlacionada: ${c.contractNumber ?? c.id}`,
      description: `Contrato coletado sem vínculo com licitação nas fontes disponíveis (pode ser dispensa/inexigibilidade, coleta parcial ou vínculo não publicado). ${ANALYZE}`,
      entityType: 'contract',
      entityId: c.id,
      evidence: { contractNumber: c.contractNumber, currentValue: c.currentValue, sourceUrl: c.sourceUrl },
      dedupeKey: `anomaly:A02:${c.id}`,
    }));
}

/** A03 — fornecedor sancionado contratado após o início da sanção importada. */
export function sanctionedSupplierAnomalies(
  contracts: {
    id: string;
    municipalityId: string;
    supplierDocument: string | null;
    supplierName: string | null;
    startDate: Date | null;
    currentValue: number | null;
  }[],
  sanctions: {
    id: string;
    registry: string;
    document: string;
    sanctionType: string | null;
    startDate: Date | null;
    endDate: Date | null;
    sourceUrl: string | null;
  }[]
): Anomaly[] {
  const digits = (s: string) => s.replace(/\D/g, '');
  const byDocument = new Map<string, typeof sanctions>();
  for (const s of sanctions) {
    const key = digits(s.document);
    if (key) byDocument.set(key, [...(byDocument.get(key) ?? []), s]);
  }
  const out: Anomaly[] = [];
  for (const c of contracts) {
    if (!c.supplierDocument || !c.startDate) continue;
    for (const s of byDocument.get(digits(c.supplierDocument)) ?? []) {
      if (!s.startDate) continue;
      const duringSanction =
        c.startDate >= s.startDate && (!s.endDate || c.startDate <= s.endDate);
      if (!duringSanction) continue;
      out.push({
        rule: 'A03',
        type: 'sanctioned_supplier_contracted',
        severity: 'high_relevance',
        title: `Fornecedor com sanção ${s.registry} contratado durante a vigência`,
        description: `Contrato iniciado em ${c.startDate.toISOString().slice(0, 10)} com fornecedor cuja sanção ${s.registry} importada de fonte oficial vigia desde ${s.startDate.toISOString().slice(0, 10)}. ${ANALYZE}`,
        entityType: 'contract',
        entityId: c.id,
        evidence: {
          supplierName: c.supplierName,
          supplierDocument: c.supplierDocument,
          contractStartDate: c.startDate.toISOString(),
          currentValue: c.currentValue,
          sanction: {
            registry: s.registry,
            type: s.sanctionType,
            startDate: s.startDate.toISOString(),
            endDate: s.endDate?.toISOString() ?? null,
            sourceUrl: s.sourceUrl,
          },
        },
        dedupeKey: `anomaly:A03:${c.id}:${s.id}`,
      });
    }
  }
  return out;
}

/**
 * A04/A05 — folha: remuneração bruta acima do teto configurável e variação
 * mensal brusca por servidor. Evidência agregada por competência; nunca
 * expõe CPF (nem mascarado) no achado.
 */
export function payrollAnomalies(
  entries: {
    id: string;
    municipalityId: string;
    publicServantId: string | null;
    year: number;
    month: number;
    role: string | null;
    grossAmount: number | null;
  }[],
  config: { ceilingBrl: number; variationPct: number }
): Anomaly[] {
  const out: Anomaly[] = [];
  if (config.ceilingBrl > 0) {
    for (const e of entries) {
      if (e.grossAmount === null || e.grossAmount <= config.ceilingBrl) continue;
      out.push({
        rule: 'A04',
        type: 'payroll_above_ceiling',
        severity: 'requires_analysis',
        title: `Remuneração bruta acima do teto configurado (${e.month}/${e.year})`,
        description: `Remuneração bruta de ${e.grossAmount} acima do teto configurado de ${config.ceilingBrl} na competência ${e.month}/${e.year} (cargo: ${e.role ?? 'não informado'}; pode incluir verbas indenizatórias/retroativos conforme a fonte). ${ANALYZE}`,
        entityType: 'payroll_entry',
        entityId: e.id,
        evidence: {
          year: e.year,
          month: e.month,
          role: e.role,
          grossAmount: e.grossAmount,
          ceilingBrl: config.ceilingBrl,
        },
        dedupeKey: `anomaly:A04:${e.id}`,
      });
    }
  }

  const byServant = new Map<string, typeof entries>();
  for (const e of entries) {
    if (!e.publicServantId || e.grossAmount === null) continue;
    byServant.set(e.publicServantId, [...(byServant.get(e.publicServantId) ?? []), e]);
  }
  for (const [servantId, group] of byServant) {
    const sorted = [...group].sort((a, b) => a.year - b.year || a.month - b.month);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      const consecutive =
        cur.year * 12 + cur.month - (prev.year * 12 + prev.month) === 1;
      if (!consecutive) continue;
      const change = pctChange(prev.grossAmount!, cur.grossAmount!);
      if (change === null || Math.abs(change) < config.variationPct) continue;
      out.push({
        rule: 'A05',
        type: 'payroll_variation',
        severity: 'attention',
        title: `Variação mensal brusca de remuneração (${cur.month}/${cur.year})`,
        description: `Remuneração bruta variou ${change.toFixed(1)}% entre ${prev.month}/${prev.year} e ${cur.month}/${cur.year} (cargo: ${cur.role ?? 'não informado'}; férias, 13º e retroativos são causas comuns). ${ANALYZE}`,
        entityType: 'public_servant',
        entityId: servantId,
        evidence: {
          role: cur.role,
          previous: { year: prev.year, month: prev.month, grossAmount: prev.grossAmount },
          current: { year: cur.year, month: cur.month, grossAmount: cur.grossAmount },
          changePct: Number(change.toFixed(2)),
          thresholdPct: config.variationPct,
        },
        dedupeKey: `anomaly:A05:${servantId}:${cur.year}:${cur.month}`,
      });
    }
  }
  return out;
}

/** A06 — degradação de API: latência média alta ou taxa de erro alta na janela. */
export function apiDegradationAnomalies(
  checks: {
    apiCatalogEntryId: string;
    apiName: string;
    ok: boolean;
    latencyMs: number | null;
    checkedAt: Date;
  }[],
  config: { latencyMs: number; errorRatePct: number; minChecks?: number }
): Anomaly[] {
  const minChecks = config.minChecks ?? 5;
  const byApi = new Map<string, typeof checks>();
  for (const c of checks) {
    byApi.set(c.apiCatalogEntryId, [...(byApi.get(c.apiCatalogEntryId) ?? []), c]);
  }
  const out: Anomaly[] = [];
  for (const [apiId, group] of byApi) {
    if (group.length < minChecks) continue;
    const errors = group.filter((c) => !c.ok).length;
    const errorRate = (errors / group.length) * 100;
    const latencies = group.map((c) => c.latencyMs).filter((v): v is number => v !== null);
    const avgLatency = latencies.length
      ? latencies.reduce((a, b) => a + b, 0) / latencies.length
      : null;
    const degraded =
      errorRate >= config.errorRatePct || (avgLatency !== null && avgLatency >= config.latencyMs);
    if (!degraded) continue;
    const day = group[group.length - 1].checkedAt.toISOString().slice(0, 10);
    out.push({
      rule: 'A06',
      type: 'api_degradation',
      severity: errorRate >= config.errorRatePct ? 'requires_analysis' : 'attention',
      title: `Degradação de API: ${group[0].apiName}`,
      description: `Nos últimos ${group.length} health checks, taxa de erro de ${errorRate.toFixed(1)}% e latência média de ${avgLatency === null ? 'sem medição' : `${Math.round(avgLatency)}ms`}. ${ANALYZE}`,
      entityType: 'api',
      entityId: apiId,
      evidence: {
        checks: group.length,
        errors,
        errorRatePct: Number(errorRate.toFixed(2)),
        avgLatencyMs: avgLatency === null ? null : Math.round(avgLatency),
        thresholds: config,
      },
      dedupeKey: `anomaly:A06:${apiId}:${day}`,
    });
  }
  return out;
}
