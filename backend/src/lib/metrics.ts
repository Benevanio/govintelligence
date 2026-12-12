/**
 * Métricas Prometheus em memória (Fase 6), sem dependência nova: contadores
 * HTTP por método/rota/status, histograma simples de latência (soma+count
 * por rota), uptime e gauges de dependência preenchidos na coleta.
 * Expostas em GET /metrics, protegido (admin) — ver rbac.ts.
 * Rótulo de rota usa o padrão da rota (req.routeOptions.url), nunca a URL
 * crua, para não explodir cardinalidade com IDs.
 */
interface RouteStats {
  count: number;
  errors: number;
  durationSumMs: number;
}

export class MetricsRegistry {
  private http = new Map<string, RouteStats>();
  private statusCounts = new Map<string, number>();
  private rateLimited = 0;
  readonly startedAt = Date.now();

  observeHttp(method: string, route: string, status: number, durationMs: number): void {
    const key = `${method} ${route}`;
    const stats = this.http.get(key) ?? { count: 0, errors: 0, durationSumMs: 0 };
    stats.count += 1;
    if (status >= 500) stats.errors += 1;
    stats.durationSumMs += durationMs;
    this.http.set(key, stats);
    const statusKey = `${Math.floor(status / 100)}xx`;
    this.statusCounts.set(statusKey, (this.statusCounts.get(statusKey) ?? 0) + 1);
    if (status === 429) this.rateLimited += 1;
  }

  render(extra: { databaseUp: boolean; redisUp: boolean | null; rateLimitMode: string }): string {
    const lines: string[] = [];
    const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    lines.push('# HELP gov_uptime_seconds Tempo desde a subida do processo');
    lines.push('# TYPE gov_uptime_seconds gauge');
    lines.push(`gov_uptime_seconds ${Math.floor((Date.now() - this.startedAt) / 1000)}`);
    lines.push('# HELP gov_http_requests_total Requisições HTTP por método e rota');
    lines.push('# TYPE gov_http_requests_total counter');
    for (const [key, stats] of [...this.http.entries()].sort()) {
      const [method, ...rest] = key.split(' ');
      const route = rest.join(' ');
      lines.push(
        `gov_http_requests_total{method="${esc(method)}",route="${esc(route)}"} ${stats.count}`
      );
      lines.push(
        `gov_http_request_errors_total{method="${esc(method)}",route="${esc(route)}"} ${stats.errors}`
      );
      lines.push(
        `gov_http_request_duration_ms_sum{method="${esc(method)}",route="${esc(route)}"} ${Math.round(stats.durationSumMs)}`
      );
    }
    lines.push('# HELP gov_http_responses_total Respostas por classe de status');
    lines.push('# TYPE gov_http_responses_total counter');
    for (const [cls, count] of [...this.statusCounts.entries()].sort()) {
      lines.push(`gov_http_responses_total{class="${cls}"} ${count}`);
    }
    lines.push('# HELP gov_rate_limited_total Respostas 429 emitidas');
    lines.push('# TYPE gov_rate_limited_total counter');
    lines.push(`gov_rate_limited_total ${this.rateLimited}`);
    lines.push('# HELP gov_dependency_up Dependência acessível (1) ou não (0)');
    lines.push('# TYPE gov_dependency_up gauge');
    lines.push(`gov_dependency_up{dependency="database"} ${extra.databaseUp ? 1 : 0}`);
    if (extra.redisUp !== null) {
      lines.push(`gov_dependency_up{dependency="redis"} ${extra.redisUp ? 1 : 0}`);
    }
    lines.push('# HELP gov_rate_limit_redis Rate limiter compartilhado via Redis (1) ou memória (0)');
    lines.push('# TYPE gov_rate_limit_redis gauge');
    lines.push(`gov_rate_limit_redis ${extra.rateLimitMode === 'redis' ? 1 : 0}`);
    return `${lines.join('\n')}\n`;
  }

  resetForTests(): void {
    this.http.clear();
    this.statusCounts.clear();
    this.rateLimited = 0;
  }
}

export const metrics = new MetricsRegistry();
