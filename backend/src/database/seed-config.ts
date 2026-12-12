/**
 * Dados de exemplo (fictícios) só entram com opt-in explícito E fora de
 * produção. O seed real (catálogo de APIs + municípios) não depende disto.
 */
export function shouldSeedSampleData(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = (env.SEED_SAMPLE_DATA ?? '').toLowerCase();
  const optedIn = flag === 'true' || flag === '1';
  return optedIn && env.NODE_ENV !== 'production';
}
