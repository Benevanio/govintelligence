/**
 * Busca textual sobre entidades coletadas usando PostgreSQL full-text
 * (tsvector/GIN, configuração 'portuguese'). Decisão: NÃO adicionar
 * OpenSearch agora — o volume atual (municípios piloto) não justifica o
 * custo operacional de outro cluster; a interface /api/search isola a
 * troca futura. Ver docs/ARQUITETURA-DADOS.md.
 */

export const SEARCH_TYPES = ['procurement', 'contract', 'supplier', 'finding', 'document'] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

export interface SearchHit {
  type: SearchType;
  id: string;
  title: string;
  snippet: string | null;
  sourceUrl: string | null;
  collectedAt: Date | string | null;
  rank: number;
  city?: string;
  state?: string;
  ibgeCode?: string | null;
}

/** Valida/normaliza a consulta do usuário (websearch_to_tsquery faz o parse seguro). */
export function normalizeSearchQuery(raw: string): string {
  const q = raw.replace(/\s+/g, ' ').trim();
  if (q.length < 2) throw new Error('Consulta de busca precisa de pelo menos 2 caracteres');
  if (q.length > 200) throw new Error('Consulta de busca excede 200 caracteres');
  return q;
}

export function parseSearchTypes(raw: string | undefined): SearchType[] {
  if (!raw) return [...SEARCH_TYPES];
  const types = raw.split(',').map((t) => t.trim()).filter(Boolean);
  for (const t of types) {
    if (!(SEARCH_TYPES as readonly string[]).includes(t)) {
      throw new Error(`Tipo de busca inválido: ${t}. Válidos: ${SEARCH_TYPES.join(', ')}`);
    }
  }
  return types as SearchType[];
}

/** Funde resultados por tipo ordenando por rank (ts_rank) desc, dedup por tipo+id. */
export function mergeSearchHits(groups: SearchHit[][], limit: number): SearchHit[] {
  const seen = new Set<string>();
  const all: SearchHit[] = [];
  for (const group of groups) {
    for (const hit of group) {
      const key = `${hit.type}:${hit.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(hit);
    }
  }
  return all.sort((a, b) => b.rank - a.rank).slice(0, limit);
}
