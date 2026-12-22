function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) {
    throw new Error(`Variável de ambiente ${name} deve ser um inteiro. Recebido: "${raw}"`);
  }
  return parsed;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === '1' || raw.toLowerCase() === 'true';
}

function str(name: string, fallback: string): string {
  const raw = process.env[name];
  return raw === undefined || raw === '' ? fallback : raw;
}

const PLACEHOLDER_SECRETS = new Set([
  'change-me',
  'changeme',
  'secret',
  'dev-secret',
  'observatorio123',
  'troque-esta-senha',
]);

/**
 * Segredo de assinatura dos tokens. Em produção é obrigatório e precisa ser
 * forte (>= 32 caracteres, sem placeholder); fora de produção, sem segredo
 * configurado, gera um efêmero por processo (sessões caem no restart).
 */
export function resolveAuthSecret(
  nodeEnv: string,
  configured: string,
  generate: () => string
): string {
  const secret = configured.trim();
  if (nodeEnv === 'production') {
    if (secret.length < 32 || PLACEHOLDER_SECRETS.has(secret.toLowerCase())) {
      throw new Error(
        'AUTH_SECRET obrigatório em produção com pelo menos 32 caracteres aleatórios. ' +
          'Gere com: openssl rand -hex 32'
      );
    }
    return secret;
  }
  return secret.length >= 16 ? secret : generate();
}

export const env = {
  nodeEnv: str('NODE_ENV', 'development'),
  isProduction: str('NODE_ENV', 'development') === 'production',
  host: str('HOST', '0.0.0.0'),
  port: int('PORT', 3001),
  logLevel: str('LOG_LEVEL', 'info'),

  corsOrigin: str('CORS_ORIGIN', 'http://localhost:3000'),
  databaseUrl: str('DATABASE_URL', ''),
  redisEnabled: bool('REDIS_ENABLED', true),
  redisUrl: str('REDIS_URL', 'redis://redis:6379'),

  portal: {
    timeoutMs: int('PORTAL_REQUEST_TIMEOUT_MS', 30_000),
    connectTimeoutMs: int('PORTAL_CONNECT_TIMEOUT_MS', 10_000),
    maxRetries: int('PORTAL_MAX_RETRIES', 3),
    retryBaseDelayMs: int('PORTAL_RETRY_BASE_DELAY_MS', 1_000),
    retryMaxDelayMs: int('PORTAL_RETRY_MAX_DELAY_MS', 15_000),
    maxConcurrency: int('PORTAL_MAX_CONCURRENCY', 2),
    minIntervalMs: int('PORTAL_MIN_INTERVAL_MS', 1_000),
    maxResponseBytes: int('PORTAL_MAX_RESPONSE_BYTES', 20 * 1024 * 1024),
    cacheTtlSeconds: int('PORTAL_CACHE_TTL_SECONDS', 3_600),
    cacheEnabled: bool('PORTAL_CACHE_ENABLED', true),
    userAgent: str(
      'PORTAL_USER_AGENT',
      'GovIntelligence/1.0 (+https://github.com/Benevanio/govintelligence)'
    ),
  },
  collection: {
    concurrency: int('COLLECTION_CONCURRENCY', 2),
    pollIntervalMs: int('COLLECTION_POLL_INTERVAL_MS', 5_000),
    workerEnabled: bool('COLLECTION_WORKER_ENABLED', true),
  },
  auth: {
    secret: str('AUTH_SECRET', ''),
    tokenTtlSeconds: int('AUTH_TOKEN_TTL_SECONDS', 8 * 60 * 60),
    // Cookie de sessão: Secure por padrão em produção (HTTPS atrás do
    // proxy). AUTH_COOKIE_SECURE=false só para teste local sem TLS.
    cookieSecure: bool('AUTH_COOKIE_SECURE', str('NODE_ENV', 'development') === 'production'),
  },
  // Atrás de Caddy/Nginx: hops de proxy confiáveis p/ X-Forwarded-For.
  // 0 = não confiar (req.ip = socket). Produção com 1 proxy reverso: 1.
  trustProxyHops: int('TRUST_PROXY_HOPS', 1),
  dashboardCacheTtlSeconds: int('DASHBOARD_CACHE_TTL_SECONDS', 60),
  territorial: {
    // Municípios vêm do IBGE automaticamente: sync na primeira subida com
    // a base vazia, ao selecionar uma UF ainda não carregada e agendamento
    // semanal. TERRITORIAL_AUTO_SYNC=false desliga (só sync manual analyst+).
    autoSync: bool('TERRITORIAL_AUTO_SYNC', true),
    syncIntervalMinutes: int('TERRITORIAL_SYNC_INTERVAL_MINUTES', 7 * 24 * 60),
  },
  osint: {
    // API oficial de busca (opcional). Sem chave, execução OSINT declara
    // indisponível; importação manual/CSV continua funcionando.
    googleCseApiKey: str('GOOGLE_CSE_API_KEY', ''),
    googleCseCx: str('GOOGLE_CSE_CX', ''),
    fetchMaxBytes: int('OSINT_FETCH_MAX_BYTES', 5 * 1024 * 1024),
    fetchTimeoutMs: int('OSINT_FETCH_TIMEOUT_MS', 15_000),
  },
  ai: {
    // Provedor de IA plugável (API compatível com OpenAI). Sem AI_API_KEY,
    // os endpoints de IA respondem 503 declarado — nunca resposta falsa.
    apiKey: str('AI_API_KEY', ''),
    baseUrl: str('AI_BASE_URL', 'https://api.openai.com/v1'),
    model: str('AI_MODEL', ''),
    timeoutMs: int('AI_TIMEOUT_MS', 60_000),
    maxContextRecords: int('AI_MAX_CONTEXT_RECORDS', 30),
  },
  alerts: {
    // Webhook genérico opcional, assinado com HMAC-SHA256. Sem URL, nenhum
    // envio externo é tentado nem fingido. E-mail/Telegram: sem infra nesta
    // fase, declarados não configurados na rota de digest.
    webhookUrl: str('ALERT_WEBHOOK_URL', ''),
    webhookSecret: str('ALERT_WEBHOOK_SECRET', ''),
    webhookTimeoutMs: int('ALERT_WEBHOOK_TIMEOUT_MS', 10_000),
  },
  anomalies: {
    fiscalVariationPct: int('ANOMALY_FISCAL_VARIATION_PCT', 50),
    payrollCeilingBrl: int('ANOMALY_PAYROLL_CEILING_BRL', 0), // 0 = teto desligado
    payrollVariationPct: int('ANOMALY_PAYROLL_VARIATION_PCT', 50),
    apiLatencyMs: int('ANOMALY_API_LATENCY_MS', 5_000),
    apiErrorRatePct: int('ANOMALY_API_ERROR_RATE_PCT', 50),
  },
  mapping: {
    // Mapeamento completo é público, sem login (Seção 19). Anti-abuso:
    // cooldown por município após concluir, fila com teto de execuções
    // simultâneas e rate limit por IP específico do disparo (abaixo).
    cooldownMinutes: int('MAPPING_COOLDOWN_MINUTES', 60),
    maxConcurrent: int('MAPPING_MAX_CONCURRENT', 2),
  },
  rateLimit: {
    windowMs: int('RATE_LIMIT_WINDOW_MS', 60_000),
    readPerIp: int('RATE_LIMIT_READ_PER_IP', 600),
    writePerIp: int('RATE_LIMIT_WRITE_PER_IP', 120),
    writePerUser: int('RATE_LIMIT_WRITE_PER_USER', 300),
    loginPerIp: int('RATE_LIMIT_LOGIN_PER_IP', 10),
    loginWindowMs: int('RATE_LIMIT_LOGIN_WINDOW_MS', 15 * 60_000),
    // Disparo público de mapeamento: teto próprio por IP (sem login).
    mappingPerIp: int('RATE_LIMIT_MAPPING_PER_IP', 30),
    mappingWindowMs: int('RATE_LIMIT_MAPPING_WINDOW_MS', 60 * 60_000),
  },
} as const;

export function corsOrigins(): string[] | boolean {
  if (env.corsOrigin === '*') {
    if (env.isProduction) {
      throw new Error(
        'CORS_ORIGIN="*" não é permitido em produção (credentials habilitado). ' +
          'Defina a origem do frontend explicitamente.'
      );
    }
    return true;
  }
  const origins = env.corsOrigin.split(',').map((o) => o.trim()).filter(Boolean);
  if (env.isProduction && origins.length === 0) {
    throw new Error('CORS_ORIGIN obrigatório em produção.');
  }
  return origins;
}
