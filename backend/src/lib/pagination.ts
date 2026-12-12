/**
 * Paginação com teto (Fase 6): nenhuma listagem HTTP aceita `limit`
 * ilimitado — um cliente não pode pedir a tabela inteira numa resposta.
 * Teto padrão 200 (exports têm teto próprio, maior e declarado).
 */
export const MAX_PAGE_LIMIT = 200;
export const MAX_EXPORT_ROWS = 10_000;

export function parsePagination(
  query: Record<string, string | undefined>,
  defaults: { page?: number; limit?: number; maxLimit?: number } = {}
): { page: number; limit: number; skip: number } {
  const maxLimit = defaults.maxLimit ?? MAX_PAGE_LIMIT;
  const page = Math.max(1, Number.parseInt(query.page ?? '', 10) || defaults.page || 1);
  const rawLimit = Number.parseInt(query.limit ?? '', 10) || defaults.limit || 20;
  const limit = Math.min(maxLimit, Math.max(1, rawLimit));
  return { page, limit, skip: (page - 1) * limit };
}

export function pageMeta(total: number, page: number, limit: number) {
  return { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}
