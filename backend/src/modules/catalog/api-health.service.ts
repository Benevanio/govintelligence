import { prisma } from '../../database/prisma';
import { portalHttp } from '../../lib/portal/portal-http-client';
import { PortalError } from '../../lib/portal/portal-error';
import { assertPublicHttpUrl, SsrfBlockedError } from '../../lib/security/ssrf-guard';
import { CircuitBreaker, schemaHashOf, sha256 } from './api-health.utils';

export { CircuitBreaker, schemaHashOf, sha256 } from './api-health.utils';

/**
 * Health check sintético das APIs do catálogo.
 *
 * - Probe GET com timeout, sem seguir redirects (destino de redirect não
 *   foi validado pela guarda anti-SSRF) e com retry/backoff do portalHttp.
 * - Registra TODA verificação em ApiHealthCheck (histórico imutável),
 *   incluindo falhas — falha escondida é proibida neste projeto.
 * - Detecta mudança de schema pelo hash das chaves do JSON.
 * - Circuit breaker em memória por API: após N falhas consecutivas,
 *   pausa os probes por uma janela e depois tenta de novo (half-open).
 * - Transições geram ApiIncident + Alert interno, com deduplicação.
 */

export interface HealthProbeResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  body?: string;
  errorCode?: string;
  errorMessage?: string;
}

export type HealthFetcher = (url: string) => Promise<HealthProbeResult>;

const defaultFetcher: HealthFetcher = async (url) => {
  const started = performance.now();
  try {
    const response = await portalHttp.get({
      portal: 'api-catalog-health',
      url,
      headers: { Accept: 'application/json' },
      maxRetries: 1,
      maxRedirects: 0,
      cacheTtlSeconds: 0,
      timeoutMs: 15000,
    });
    return {
      ok: response.status >= 200 && response.status < 400,
      statusCode: response.status,
      latencyMs: Math.round(response.durationMs),
      body: response.data,
    };
  } catch (err) {
    if (err instanceof PortalError) {
      return {
        ok: false,
        statusCode: err.httpStatus,
        latencyMs: Math.round(err.durationMs),
        errorCode: err.code,
        errorMessage: err.message,
      };
    }
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      errorCode: 'UNKNOWN',
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
};

const breaker = new CircuitBreaker();

export interface RunHealthCheckOutcome {
  skipped?: 'circuit_open';
  checkId?: string;
  ok?: boolean;
  statusCode?: number;
  latencyMs?: number;
  schemaChanged?: boolean;
  errorCode?: string;
}

export async function runApiHealthCheck(
  entryId: string,
  fetcher: HealthFetcher = defaultFetcher
): Promise<RunHealthCheckOutcome> {
  const entry = await prisma.apiCatalogEntry.findUnique({ where: { id: entryId } });
  if (!entry) throw new Error(`ApiCatalogEntry não encontrada: ${entryId}`);

  if (!breaker.canRequest(entry.id)) {
    return { skipped: 'circuit_open' };
  }

  const url = entry.healthCheckUrl ?? entry.officialUrl;
  let result: HealthProbeResult;

  try {
    await assertPublicHttpUrl(url);
    result = await fetcher(url);
  } catch (err) {
    result = {
      ok: false,
      latencyMs: 0,
      errorCode: err instanceof SsrfBlockedError ? 'SSRF_BLOCKED' : 'UNKNOWN',
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }

  const schemaHash = result.body ? schemaHashOf(result.body) : undefined;
  const contentHash = result.body ? sha256(result.body) : undefined;
  const schemaChanged = Boolean(
    result.ok && schemaHash && entry.lastSchemaHash && schemaHash !== entry.lastSchemaHash
  );

  const check = await prisma.apiHealthCheck.create({
    data: {
      apiCatalogEntryId: entry.id,
      ok: result.ok,
      statusCode: result.statusCode,
      latencyMs: result.latencyMs,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      schemaHash,
      contentHash,
      schemaChanged,
    },
  });

  const wasDown = entry.status === 'down' || entry.consecutiveFailures > 0;
  const consecutiveFailures = result.ok ? 0 : entry.consecutiveFailures + 1;

  await prisma.apiCatalogEntry.update({
    where: { id: entry.id },
    data: {
      status: result.ok ? 'operational' : 'down',
      lastCheckedAt: new Date(),
      lastStatusCode: result.statusCode,
      lastLatencyMs: result.latencyMs,
      ...(schemaHash ? { lastSchemaHash: schemaHash } : {}),
      consecutiveFailures,
      ...(result.ok && !entry.validatedAt
        ? {
            validatedAt: new Date(),
            validationEvidence: `Health check automático OK em ${new Date().toISOString()} — GET ${url} respondeu ${result.statusCode ?? 'sem status'}.`,
          }
        : {}),
    },
  });

  if (result.ok) {
    breaker.recordSuccess(entry.id);
    if (wasDown) {
      await resolveOpenIncidents(entry.id, 'downtime');
      await createAlert({
        apiCatalogEntryId: entry.id,
        type: 'api_up',
        severity: 'info',
        title: `${entry.name} voltou a responder`,
        message: `GET ${url} respondeu ${result.statusCode ?? ''} em ${result.latencyMs}ms.`,
        dedupeKey: `api_up:${entry.id}:${check.id}`,
      });
    }
    if (schemaChanged) {
      const incident = await prisma.apiIncident.create({
        data: {
          apiCatalogEntryId: entry.id,
          type: 'schema_change',
          title: `Schema de ${entry.name} mudou`,
          detail: `Hash de chaves anterior ${entry.lastSchemaHash} → novo ${schemaHash}. Verificar documentação/versão da API.`,
        },
      });
      await createAlert({
        apiCatalogEntryId: entry.id,
        incidentId: incident.id,
        type: 'schema_change',
        severity: 'warning',
        title: incident.title,
        message: incident.detail ?? '',
        dedupeKey: `schema_change:${entry.id}:${schemaHash}`,
      });
    }
  } else {
    breaker.recordFailure(entry.id);
    if (!wasDown) {
      const incident = await prisma.apiIncident.create({
        data: {
          apiCatalogEntryId: entry.id,
          type: 'downtime',
          title: `${entry.name} parou de responder`,
          detail: result.errorMessage ?? `HTTP ${result.statusCode ?? 'sem resposta'}`,
        },
      });
      await createAlert({
        apiCatalogEntryId: entry.id,
        incidentId: incident.id,
        type: 'api_down',
        severity: 'critical',
        title: incident.title,
        message: incident.detail ?? '',
        dedupeKey: `api_down:${entry.id}:${incident.id}`,
      });
    }
  }

  return {
    checkId: check.id,
    ok: result.ok,
    statusCode: result.statusCode,
    latencyMs: result.latencyMs,
    schemaChanged,
    errorCode: result.errorCode,
  };
}

async function resolveOpenIncidents(entryId: string, type: string): Promise<void> {
  await prisma.apiIncident.updateMany({
    where: { apiCatalogEntryId: entryId, type, status: 'open' },
    data: { status: 'resolved', resolvedAt: new Date() },
  });
}

async function createAlert(data: {
  apiCatalogEntryId: string;
  incidentId?: string;
  type: string;
  severity: string;
  title: string;
  message: string;
  dedupeKey: string;
}): Promise<void> {
  // Deduplicação: mesmo dedupeKey nunca gera segundo alerta.
  await prisma.alert.upsert({
    where: { dedupeKey: data.dedupeKey },
    update: {},
    create: data,
  });
}
