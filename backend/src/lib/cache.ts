import { getRedis, redisAvailable } from './redis';

/**
 * Cache chave-valor com TTL declarado (Fase 6, dashboard overview).
 * Backend: Redis quando disponível (compartilhado entre réplicas);
 * senão memória do processo — o modo efetivo é exposto em `mode()` e no
 * header X-Cache-Mode, nunca fingido. Falha de Redis degrada para
 * memória/miss, sem derrubar a rota.
 */
export type CacheMode = 'redis' | 'memory';

interface MemoryEntry {
  value: string;
  expiresAt: number;
}

export class TtlCache {
  private memory = new Map<string, MemoryEntry>();

  constructor(private readonly now: () => number = Date.now) {}

  mode(): CacheMode {
    return redisAvailable() ? 'redis' : 'memory';
  }

  async get<T>(key: string): Promise<T | null> {
    if (redisAvailable()) {
      try {
        const raw = await getRedis()?.get(key);
        if (raw) return JSON.parse(raw) as T;
        return null;
      } catch {
        // degrada para memória abaixo
      }
    }
    const entry = this.memory.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.memory.delete(key);
      return null;
    }
    return JSON.parse(entry.value) as T;
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const raw = JSON.stringify(value);
    if (redisAvailable()) {
      try {
        await getRedis()?.set(key, raw, 'EX', ttlSeconds);
        return;
      } catch {
        // degrada para memória abaixo
      }
    }
    this.memory.set(key, { value: raw, expiresAt: this.now() + ttlSeconds * 1000 });
    if (this.memory.size > 500) this.prune();
  }

  prune(): void {
    const now = this.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) this.memory.delete(key);
    }
  }

  clearMemoryForTests(): void {
    this.memory.clear();
  }
}

export const dashboardCache = new TtlCache();
