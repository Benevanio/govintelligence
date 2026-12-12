import { prisma } from '../../database/prisma';

/**
 * Alerta de degradação (Fase 6): transição saudável -> degradado de uma
 * dependência (banco/Redis) gera Alert interno deduplicado por dia;
 * recuperação resolve o alerta aberto. Reusa o modelo Alert existente —
 * nenhum canal externo é fingido. Falha ao gravar o alerta nunca derruba
 * o health check (banco fora = justamente quando gravar pode falhar).
 */
export interface DegradationStore {
  upsertOpen(dedupeKey: string, title: string, message: string): Promise<void>;
  resolveOpen(dedupeKeyPrefix: string): Promise<void>;
}

export const prismaDegradationStore: DegradationStore = {
  async upsertOpen(dedupeKey, title, message) {
    await prisma.alert.upsert({
      where: { dedupeKey },
      update: { status: 'open', resolvedAt: null, message },
      create: {
        type: 'service_degradation',
        severity: 'critical',
        title,
        message,
        status: 'open',
        dedupeKey,
        entityType: 'service',
        entityId: dedupeKey.split(':')[1] ?? 'unknown',
      },
    });
  },
  async resolveOpen(dedupeKeyPrefix) {
    await prisma.alert.updateMany({
      where: { dedupeKey: { startsWith: dedupeKeyPrefix }, status: 'open' },
      data: { status: 'resolved', resolvedAt: new Date() },
    });
  },
};

export class DegradationWatcher {
  private state = new Map<string, boolean>(); // dependency -> ok

  constructor(
    private readonly store: DegradationStore = prismaDegradationStore,
    private readonly now: () => Date = () => new Date()
  ) {}

  /** Retorna true se houve transição (para teste/observabilidade). */
  async observe(dependency: string, ok: boolean, detail?: string): Promise<boolean> {
    const previous = this.state.get(dependency);
    this.state.set(dependency, ok);
    if (previous === ok) return false;
    const day = this.now().toISOString().slice(0, 10);
    try {
      if (!ok) {
        await this.store.upsertOpen(
          `service_degradation:${dependency}:${day}`,
          `Dependência degradada: ${dependency}`,
          `Health check detectou ${dependency} indisponível${detail ? `: ${detail}` : ''}. ` +
            'Isso é um sinal operacional para análise, não uma conclusão sobre dados.'
        );
      } else if (previous === false) {
        await this.store.resolveOpen(`service_degradation:${dependency}:`);
      }
    } catch {
      // Banco fora do ar: o alerta não pode ser gravado agora; o health
      // continua respondendo 503 e a próxima transição tenta de novo.
    }
    return previous !== undefined || !ok;
  }
}

export const degradationWatcher = new DegradationWatcher();
