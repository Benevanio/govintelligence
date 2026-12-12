import { portalHttp } from '../../lib/portal/portal-http-client';

/** Busca JSON injetável para teste sem rede (mesmo padrão do PncpFetcher). */
export type JsonFetcher = (args: {
  url: string;
  params?: Record<string, string | number | undefined>;
  correlationId?: string;
}) => Promise<unknown>;

export function makeJsonFetcher(portal: string): JsonFetcher {
  return async ({ url, params, correlationId }) => {
    const response = await portalHttp.get({
      portal,
      url,
      params,
      headers: { Accept: 'application/json' },
      correlationId,
    });
    if (response.status === 204 || !response.data.trim()) return null;
    return JSON.parse(response.data) as unknown;
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number') return String(value);
  return undefined;
}

export function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}
