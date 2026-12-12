export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number; // epoch ms
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Rate limiter de janela fixa. Fase 6: contador compartilhado no Redis
 * (SharedRateLimiter, script Lua atômico INCR+PEXPIRE) quando o Redis
 * está disponível — vale entre réplicas. Sem Redis, fallback declarado
 * para memória por processo (RateLimiter); o modo efetivo aparece no
 * header X-RateLimit-Mode e em /metrics, nunca fingido.
 */
export class RateLimiter {
  private buckets = new Map<string, Bucket>();

  constructor(private readonly now: () => number = Date.now) {}

  check(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = this.now();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    const allowed = bucket.count <= limit;
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - bucket.count),
      resetAt: bucket.resetAt,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  /** Remove janelas expiradas para a memória não crescer sem limite. */
  prune(): void {
    const now = this.now();
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}


export interface RedisLike {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

const INCR_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
return {count, ttl}
`;

export type RateLimitMode = 'redis' | 'memory';

export class SharedRateLimiter {
  private readonly memory: RateLimiter;
  private lastMode: RateLimitMode = 'memory';

  constructor(
    private readonly redisProvider: () => RedisLike | null,
    now: () => number = Date.now
  ) {
    this.memory = new RateLimiter(now);
  }

  mode(): RateLimitMode {
    return this.lastMode;
  }

  prune(): void {
    this.memory.prune();
  }

  async check(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const redis = this.redisProvider();
    if (redis) {
      try {
        const raw = (await redis.eval(
          INCR_SCRIPT,
          1,
          `ratelimit:${key}`,
          windowMs
        )) as [number, number];
        const count = Number(raw[0]);
        const ttlMs = Number(raw[1]) > 0 ? Number(raw[1]) : windowMs;
        this.lastMode = 'redis';
        const allowed = count <= limit;
        return {
          allowed,
          limit,
          remaining: Math.max(0, limit - count),
          resetAt: Date.now() + ttlMs,
          retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(ttlMs / 1000)),
        };
      } catch {
        // Redis caiu no meio: degrada para memória (declarado), não abre a porteira.
      }
    }
    this.lastMode = 'memory';
    return this.memory.check(key, limit, windowMs);
  }
}
