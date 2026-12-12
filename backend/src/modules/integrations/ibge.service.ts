import { prisma } from '../../database/prisma';
import { JsonFetcher, isRecord, makeJsonFetcher, num, str } from './http-json';

/**
 * Coletor IBGE — localidades e população estimada.
 *
 * Validado ao vivo em 2026-12-12: Localidades responde 200; população via
 * agregados 6579 (estimativas) / variável 9324 retornou 27.345 hab. para
 * Porto da Folha (2805604) em 2026. População alimenta gasto per capita.
 */

export const IBGE_LOCALIDADES_URL = 'https://servicodados.ibge.gov.br/api/v1/localidades';
export const IBGE_AGREGADOS_URL = 'https://servicodados.ibge.gov.br/api/v3/agregados';
export const POPULATION_SOURCE = 'IBGE agregados 6579/9324';

export interface IbgeMunicipality {
  ibgeCode: string;
  name: string;
  state?: string;
  rawData: Record<string, unknown>;
}

export function mapIbgeMunicipality(item: Record<string, unknown>): IbgeMunicipality | null {
  const ibgeCode = str(item.id);
  const name = str(item.nome);
  if (!ibgeCode || !name) return null;
  const microrregiao = isRecord(item.microrregiao) ? item.microrregiao : undefined;
  const mesorregiao = microrregiao && isRecord(microrregiao.mesorregiao) ? microrregiao.mesorregiao : undefined;
  const uf = mesorregiao && isRecord(mesorregiao.UF) ? mesorregiao.UF : undefined;
  return { ibgeCode, name, state: uf ? str(uf.sigla) : undefined, rawData: item };
}

/**
 * Payload de agregados: [{ resultados: [{ series: [{ serie: {"2026": "27345"} }] }] }]
 * Retorna o ano mais recente com valor numérico; "..." e "-" do IBGE são
 * ausência de dado, não zero.
 */
export function parsePopulation(payload: unknown): { population: number; year: number } | null {
  if (!Array.isArray(payload)) return null;
  let best: { population: number; year: number } | null = null;
  for (const variable of payload.filter(isRecord)) {
    const resultados = Array.isArray(variable.resultados) ? variable.resultados.filter(isRecord) : [];
    for (const resultado of resultados) {
      const series = Array.isArray(resultado.series) ? resultado.series.filter(isRecord) : [];
      for (const serie of series) {
        if (!isRecord(serie.serie)) continue;
        for (const [yearRaw, valueRaw] of Object.entries(serie.serie)) {
          const year = num(yearRaw);
          const population = num(valueRaw);
          if (year && population && (!best || year > best.year)) best = { population, year };
        }
      }
    }
  }
  return best;
}

export async function collectIbgeMunicipality(
  args: { municipalityId: string; ibgeCode: string },
  fetcher: JsonFetcher = makeJsonFetcher('IBGE')
): Promise<{ name?: string; population?: number; populationYear?: number }> {
  const localityPayload = await fetcher({
    url: `${IBGE_LOCALIDADES_URL}/municipios/${args.ibgeCode}`,
  });
  const locality = isRecord(localityPayload) ? mapIbgeMunicipality(localityPayload) : null;

  const populationPayload = await fetcher({
    url: `${IBGE_AGREGADOS_URL}/6579/periodos/-1/variaveis/9324`,
    params: { localidades: `N6[${args.ibgeCode}]` },
  });
  const population = parsePopulation(populationPayload);

  await prisma.municipality.update({
    where: { id: args.municipalityId },
    data: {
      ...(population
        ? {
            population: population.population,
            populationYear: population.year,
            populationSource: POPULATION_SOURCE,
          }
        : {}),
    },
  });

  return {
    name: locality?.name,
    population: population?.population,
    populationYear: population?.year,
  };
}
