import { createHmac } from 'node:crypto';

/**
 * Alertas inteligentes (Fase 4): priorização, agrupamento por entidade e
 * digest. Canal externo real: webhook genérico assinado com HMAC-SHA256,
 * com timeout e retry — só quando ALERT_WEBHOOK_URL está configurada.
 * E-mail/Telegram não têm infra nesta fase e são declarados não
 * configurados; nenhum envio é fingido.
 */

export interface AlertLike {
  id: string;
  type: string;
  severity: string; // info, warning, critical
  title: string;
  message: string;
  status: string;
  entityType?: string | null;
  entityId?: string | null;
  municipalityId?: string | null;
  createdAt: Date | string;
}

const SEVERITY_WEIGHT: Record<string, number> = { critical: 3, warning: 2, info: 1 };

/** Score de prioridade: severidade domina; recência desempata (janela 7d). */
export function alertPriority(alert: AlertLike, now: Date = new Date()): number {
  const severity = SEVERITY_WEIGHT[alert.severity] ?? 1;
  const ageHours = Math.max(
    0,
    (now.getTime() - new Date(alert.createdAt).getTime()) / 3_600_000
  );
  const recency = Math.max(0, 1 - ageHours / (7 * 24));
  return severity * 100 + recency * 10;
}

export function prioritizeAlerts<T extends AlertLike>(alerts: T[], now: Date = new Date()): T[] {
  return [...alerts].sort((a, b) => alertPriority(b, now) - alertPriority(a, now));
}

export interface AlertGroup {
  entityType: string;
  entityId: string;
  count: number;
  highestSeverity: string;
  alerts: AlertLike[];
}

/** Agrupa por entidade; alertas sem entidade caem no grupo do próprio tipo. */
export function groupAlertsByEntity(alerts: AlertLike[]): AlertGroup[] {
  const groups = new Map<string, AlertGroup>();
  for (const alert of prioritizeAlerts(alerts)) {
    const entityType = alert.entityType ?? 'type';
    const entityId = alert.entityId ?? alert.type;
    const key = `${entityType}:${entityId}`;
    const group = groups.get(key) ?? {
      entityType,
      entityId,
      count: 0,
      highestSeverity: 'info',
      alerts: [],
    };
    group.alerts.push(alert);
    group.count = group.alerts.length;
    if ((SEVERITY_WEIGHT[alert.severity] ?? 1) > (SEVERITY_WEIGHT[group.highestSeverity] ?? 1)) {
      group.highestSeverity = alert.severity;
    }
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (a, b) =>
      (SEVERITY_WEIGHT[b.highestSeverity] ?? 1) - (SEVERITY_WEIGHT[a.highestSeverity] ?? 1) ||
      b.count - a.count
  );
}

export interface AlertDigest {
  generatedAt: string;
  totalOpen: number;
  bySeverity: Record<string, number>;
  byType: Record<string, number>;
  groups: AlertGroup[];
  channels: { webhook: 'configured' | 'not_configured'; email: 'not_configured'; telegram: 'not_configured' };
}

export function buildAlertDigest(
  alerts: AlertLike[],
  channels: { webhookConfigured: boolean },
  now: Date = new Date()
): AlertDigest {
  const open = alerts.filter((a) => a.status === 'open');
  const bySeverity: Record<string, number> = {};
  const byType: Record<string, number> = {};
  for (const a of open) {
    bySeverity[a.severity] = (bySeverity[a.severity] ?? 0) + 1;
    byType[a.type] = (byType[a.type] ?? 0) + 1;
  }
  return {
    generatedAt: now.toISOString(),
    totalOpen: open.length,
    bySeverity,
    byType,
    groups: groupAlertsByEntity(open),
    channels: {
      webhook: channels.webhookConfigured ? 'configured' : 'not_configured',
      email: 'not_configured',
      telegram: 'not_configured',
    },
  };
}

export function signWebhookPayload(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

type FetchFn = typeof fetch;

/**
 * Envia o digest ao webhook configurado, com assinatura HMAC (se houver
 * segredo), timeout e retry com backoff curto. Retorna o resultado real —
 * sem URL configurada, declara not_configured sem tentar nada.
 */
export async function dispatchAlertWebhook(
  config: { url: string; secret: string; timeoutMs: number },
  digest: AlertDigest,
  fetchFn: FetchFn = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<{ status: 'sent' | 'failed' | 'not_configured'; attempts: number; httpStatus?: number; error?: string }> {
  if (!config.url) return { status: 'not_configured', attempts: 0 };
  const body = JSON.stringify({ event: 'alert_digest', digest });
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (config.secret) headers['x-govintelligence-signature'] = signWebhookPayload(config.secret, body);

  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const res = await fetchFn(config.url, {
        method: 'POST',
        signal: controller.signal,
        headers,
        body,
      });
      if (res.ok) return { status: 'sent', attempts: attempt, httpStatus: res.status };
      lastError = `HTTP ${res.status}`;
      if (res.status < 500) {
        return { status: 'failed', attempts: attempt, httpStatus: res.status, error: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
    if (attempt < 3) await sleep(250 * attempt);
  }
  return { status: 'failed', attempts: 3, error: lastError };
}
