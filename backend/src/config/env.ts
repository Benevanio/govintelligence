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
      'ObservatorioGastosPublicos/1.0 (+https://github.com/observatorio-gastos-publicos)'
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
  },
  osint: {
    // API oficial de busca (opcional). Sem chave, execução OSINT declara
    // indisponível; importação manual/CSV continua funcionando.
    googleCseApiKey: str('GOOGLE_CSE_API_KEY', ''),
    googleCseCx: str('GOOGLE_CSE_CX', ''),
    fetchMaxBytes: int('OSINT_FETCH_MAX_BYTES', 5 * 1024 * 1024),
    fetchTimeoutMs: int('OSINT_FETCH_TIMEOUT_MS', 15_000),
  },
  rateLimit: {
    windowMs: int('RATE_LIMIT_WINDOW_MS', 60_000),
    readPerIp: int('RATE_LIMIT_READ_PER_IP', 600),
    writePerIp: int('RATE_LIMIT_WRITE_PER_IP', 120),
    writePerUser: int('RATE_LIMIT_WRITE_PER_USER', 300),
    loginPerIp: int('RATE_LIMIT_LOGIN_PER_IP', 10),
    loginWindowMs: int('RATE_LIMIT_LOGIN_WINDOW_MS', 15 * 60_000),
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
