/**
 * Agregador do dashboard central (Fase 5). Funções puras de filtro/ranking
 * separadas da rota para teste sem banco.
 */
export interface DashboardFilters {
  state?: string;
  municipalityId?: string;
  from?: Date;
  to?: Date;
  source?: string; // collectionMethod (pncp, scraping, import...)
  severity?: string; // relevância de achados/alertas
}

export function parseDashboardFilters(q: Record<string, string | undefined>): DashboardFilters {
  const parseDate = (v?: string) => {
    if (!v) return undefined;
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) throw new Error(`Data inválida: ${v}`);
    return d;
  };
  const from = parseDate(q.from);
  const to = parseDate(q.to);
  if (from && to && from > to) throw new Error('Período inválido: from depois de to');
  const state = q.state?.trim().toUpperCase();
  if (state && !/^[A-Z]{2}$/.test(state)) throw new Error('UF inválida');
  return {
    state: state || undefined,
    municipalityId: q.municipalityId || undefined,
    from,
    to,
    source: q.source?.trim() || undefined,
    severity: q.severity?.trim() || undefined,
  };
}

const SEVERITY_RANK: Record<string, number> = {
  critical: 0, high_relevance: 0, warning: 1, requires_analysis: 1,
  attention: 2, info: 3, informative: 3,
};

export function severityRank(severity?: string | null): number {
  return SEVERITY_RANK[severity ?? ''] ?? 4;
}

/** Alertas priorizados: severidade, depois mais recentes. Não muta a entrada. */
export function prioritizeAlerts<T extends { severity?: string | null; createdAt: Date | string }>(
  alerts: T[],
  limit = 10
): T[] {
  return [...alerts]
    .sort((a, b) => {
      const bySeverity = severityRank(a.severity) - severityRank(b.severity);
      if (bySeverity !== 0) return bySeverity;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    })
    .slice(0, limit);
}

/** Gasto per capita só com população real > 0; ausência nunca vira zero. */
export function perCapita(total: number | null | undefined, population?: number | null): number | null {
  if (total == null || !population || population <= 0) return null;
  return total / population;
}
