import { sleep } from './concurrency';
import { PortalError } from './portal-error';
import { portalHttp } from './portal-http-client';

/**
 * Acesso único ao PNCP. A fonte bloqueia o IP com 429, sem Retry-After, por
 * cerca de 40 s; a cada 2 s ainda houve 3 negativas em 72 (medido em 2026-12-22). O
 * ritmo é compartilhado para que municípios em paralelo não se somem.
 */
export const PNCP_MIN_INTERVAL_MS = 2_500;
const RATE_LIMIT_WAITS_MS = [45_000, 60_000, 90_000];

export interface PncpRequest {
  url: string;
  params?: Record<string, string | number | undefined>;
  correlationId?: string;
  signal?: AbortSignal;
}

export const isRateLimited = (err: unknown): boolean => err instanceof PortalError && err.code === 'HTTP_429';

export function createPacedClient(
  send: (request: PncpRequest) => Promise<unknown>,
  { intervalMs = PNCP_MIN_INTERVAL_MS, waits = RATE_LIMIT_WAITS_MS, wait = sleep as (ms: number) => Promise<unknown> } = {}
) {
  let nextAt = 0;

  return async (request: PncpRequest): Promise<unknown> => {
    for (let attempt = 0; ; attempt++) {
      const startAt = Math.max(nextAt, Date.now());
      nextAt = startAt + intervalMs;
      if (startAt > Date.now()) await wait(startAt - Date.now());
      try {
        return await send(request);
      } catch (err) {
        if (!isRateLimited(err) || attempt >= waits.length || request.signal?.aborted) throw err;
        // O bloqueio é do IP: a pausa vale para todas as consultas.
        nextAt = Math.max(nextAt, Date.now() + waits[attempt]);
      }
    }
  };
}

export const pncpGet = createPacedClient(async ({ url, params, correlationId, signal }) => {
  const request = {
    portal: 'PNCP',
    url,
    params,
    headers: { Accept: 'application/json' },
    correlationId,
    signal,
    timeoutMs: 75_000, // /contratos chegou a 45 s por página em 2026-12-22
    maxRetries: 0, // insistência é decidida aqui e pela divisão de janela
  };
  const response = await portalHttp.get(request);
  if (response.status === 204 || !response.data.trim()) return null; // janela vazia
  return JSON.parse(response.data) as unknown;
});
