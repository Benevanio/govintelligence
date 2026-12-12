import { createHash } from 'crypto';

/**
 * Helpers puros do monitoramento (sem Prisma/rede), separados para teste
 * unitário e reuso: circuit breaker, hash de schema e hash de conteúdo.
 */

export class CircuitBreaker {
  private failures = new Map<string, { count: number; openedUntil: number }>();

  constructor(
    private readonly threshold = 3,
    private readonly openMs = 5 * 60 * 1000,
    private readonly now: () => number = () => Date.now()
  ) {}

  canRequest(key: string): boolean {
    const state = this.failures.get(key);
    if (!state) return true;
    if (state.count < this.threshold) return true;
    return this.now() >= state.openedUntil; // half-open: permite uma tentativa
  }

  recordSuccess(key: string): void {
    this.failures.delete(key);
  }

  recordFailure(key: string): void {
    const state = this.failures.get(key) ?? { count: 0, openedUntil: 0 };
    state.count += 1;
    if (state.count >= this.threshold) {
      state.openedUntil = this.now() + this.openMs;
    }
    this.failures.set(key, state);
  }

  isOpen(key: string): boolean {
    return !this.canRequest(key);
  }
}


/**
 * Hash do "formato" de um JSON: caminhos de chaves ordenados, sem valores.
 * Mudança de valor não muda o hash; campo novo/removido muda.
 * Corpo não-JSON retorna undefined (sem detecção de schema).
 */
export function schemaHashOf(body: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  const paths = new Set<string>();
  collectKeyPaths(parsed, '$', 0, paths);
  return sha256([...paths].sort().join('\n'));
}

function collectKeyPaths(value: unknown, path: string, depth: number, out: Set<string>): void {
  if (depth > 6 || out.size > 5000) return;
  if (Array.isArray(value)) {
    out.add(`${path}[]`);
    if (value.length > 0) collectKeyPaths(value[0], `${path}[]`, depth + 1, out);
    return;
  }
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out.add(`${path}.${key}`);
      collectKeyPaths((value as Record<string, unknown>)[key], `${path}.${key}`, depth + 1, out);
    }
    return;
  }
  out.add(`${path}:${typeof value}`);
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
