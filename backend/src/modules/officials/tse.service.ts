import { prisma } from '../../database/prisma';
import { httpRangeReader, readZipEntry } from '../../lib/remote-zip';

/**
 * Eleitos municipais — dados abertos do TSE.
 *
 * Validado ao vivo em 2026-12-22 (SE: 5.586 candidaturas; Porto da Folha:
 * prefeito, vice e 11 vereadores). Os CSVs são latin1, separados por `;`.
 *
 * A API do DivulgaCandContas responde 403 a clientes automáticos; por isso
 * usamos só o CDN de dados abertos. O TSE tem código próprio de município,
 * ligado ao IBGE pela tabela oficial municipio_tse_ibge.
 *
 * O arquivo traz CPF, título, e-mail e nascimento: nada disso é lido.
 */

export const TSE_SOURCE = 'TSE';
export const TSE_ELECTION_YEAR = 2024;
export const TSE_DATASET_URL = `https://dadosabertos.tse.jus.br/dataset/candidatos-${TSE_ELECTION_YEAR}`;
const CDN = 'https://cdn.tse.jus.br/estatistica/sead/odsele';

const OFFICES: Record<string, string> = {
  PREFEITO: 'prefeito',
  'VICE-PREFEITO': 'vice_prefeito',
  VEREADOR: 'vereador',
};

export interface ElectedRow {
  tseCode: string;
  candidateId: string;
  name: string;
  ballotName?: string;
  office: string;
  party?: string;
  electionDate?: Date;
  electionType?: string;
  result: string;
}

export interface TseFetcher {
  candidates(uf: string, year: number): Promise<string>;
  municipalityCodes(): Promise<string>;
}

export const defaultTseFetcher: TseFetcher = {
  candidates: (uf, year) =>
    fetchCsv(`${CDN}/consulta_cand/consulta_cand_${year}.zip`, `consulta_cand_${year}_${uf}.csv`),
  municipalityCodes: () =>
    fetchCsv(`${CDN}/municipio_tse_ibge/municipio_tse_ibge.zip`, 'municipio_tse_ibge.csv'),
};

async function fetchCsv(url: string, entry: string): Promise<string> {
  const data = await readZipEntry(httpRangeReader(url), (name) => name === entry);
  if (!data) throw new Error(`TSE: arquivo ${entry} não encontrado em ${url}`);
  return data.toString('latin1');
}

function splitLine(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (char === ';' && !quoted) {
      cells.push(cell);
      cell = '';
    } else cell += char;
  }
  cells.push(cell);
  return cells;
}

function* readRows(csv: string): Generator<(column: string) => string | undefined> {
  let start = 0;
  let header: Map<string, number> | null = null;
  while (start < csv.length) {
    let end = csv.indexOf('\n', start);
    if (end < 0) end = csv.length;
    const line = csv.slice(start, end).replace(/\r$/, '');
    start = end + 1;
    if (!line) continue;
    const cells = splitLine(line);
    if (!header) {
      header = new Map(cells.map((name, index) => [name.replace(/^\uFEFF/, ''), index]));
      continue;
    }
    const columns = header;
    yield (column) => {
      const value = cells[columns.get(column) ?? -1]?.trim();
      return !value || /^#(NULO|NE)#?$/.test(value) ? undefined : value;
    };
  }
}

/** Só quem o TSE totalizou como eleito; suplente e não eleito ficam fora. */
export function parseElected(csv: string): ElectedRow[] {
  const elected = new Map<string, ElectedRow>();
  for (const get of readRows(csv)) {
    const result = get('DS_SIT_TOT_TURNO');
    const office = OFFICES[get('DS_CARGO')?.toUpperCase() ?? ''];
    const candidateId = get('SQ_CANDIDATO');
    const tseCode = get('SG_UE');
    const name = get('NM_CANDIDATO');
    if (!result || !/^ELEITO/i.test(result) || !office || !candidateId || !tseCode || !name) continue;
    elected.set(candidateId, {
      tseCode: tseCode.padStart(5, '0'),
      candidateId,
      name,
      ballotName: get('NM_URNA_CANDIDATO'),
      office,
      party: get('SG_PARTIDO'),
      electionDate: parseBrDate(get('DT_ELEICAO')),
      electionType: get('NM_TIPO_ELEICAO'),
      result,
    });
  }
  return [...elected.values()];
}

/** Código TSE → código IBGE, da tabela oficial. */
export function parseMunicipalityCodes(csv: string): Map<string, string> {
  const codes = new Map<string, string>();
  for (const get of readRows(csv)) {
    const tse = get('CD_MUNICIPIO_TSE');
    const ibge = get('CD_MUNICIPIO_IBGE');
    if (tse && ibge) codes.set(tse.padStart(5, '0'), ibge);
  }
  return codes;
}

function parseBrDate(value?: string): Date | undefined {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value ?? '');
  return match ? new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]))) : undefined;
}

export interface OfficialsSyncResult {
  uf: string;
  electionYear: number;
  officials: number;
  municipalities: number;
  unmatched: number;
}

const inFlight = new Map<string, Promise<OfficialsSyncResult>>();

/** O TSE publica por UF: uma carga atende todos os municípios do estado. */
export function syncElectedOfficials(
  uf: string,
  fetcher: TseFetcher = defaultTseFetcher,
  year = TSE_ELECTION_YEAR
): Promise<OfficialsSyncResult> {
  const key = `${uf}:${year}`;
  const running = inFlight.get(key);
  if (running) return running;
  const promise = runSync(uf, fetcher, year).finally(() => inFlight.delete(key));
  inFlight.set(key, promise);
  return promise;
}

async function runSync(uf: string, fetcher: TseFetcher, year: number): Promise<OfficialsSyncResult> {
  const [candidatesCsv, codesCsv] = await Promise.all([
    fetcher.candidates(uf, year),
    fetcher.municipalityCodes(),
  ]);
  const elected = parseElected(candidatesCsv);
  if (elected.length === 0) throw new Error(`TSE: nenhum eleito no arquivo de ${uf}/${year}.`);
  const codes = parseMunicipalityCodes(codesCsv);
  const municipalities = new Map(
    (
      await prisma.municipality.findMany({
        where: { state: uf, ibgeCode: { not: null } },
        select: { id: true, ibgeCode: true },
      })
    ).map((m) => [m.ibgeCode as string, m.id])
  );

  const collectedAt = new Date();
  let unmatched = 0;
  const rows = elected.flatMap((row) => {
    const municipalityId = municipalities.get(codes.get(row.tseCode) ?? '');
    if (!municipalityId) {
      unmatched++;
      return [];
    }
    const { tseCode: _tseCode, candidateId, ...data } = row;
    return [
      {
        ...data,
        municipalityId,
        electionYear: year,
        termStartYear: year + 1,
        termEndYear: year + 4,
        source: TSE_SOURCE,
        externalId: `${year}:${candidateId}`,
        sourceUrl: TSE_DATASET_URL,
        collectedAt,
      },
    ];
  });

  // A lista vem completa da fonte: quem perdeu o mandato na retotalização
  // deixa de constar como eleito e precisa sair daqui também.
  await prisma.$transaction(
    async (tx) => {
      await tx.electedOfficial.deleteMany({
        where: { source: TSE_SOURCE, electionYear: year, municipality: { state: uf } },
      });
      for (let i = 0; i < rows.length; i += 1000) {
        await tx.electedOfficial.createMany({ data: rows.slice(i, i + 1000) });
      }
    },
    { timeout: 60_000 }
  );

  return {
    uf,
    electionYear: year,
    officials: rows.length,
    municipalities: new Set(rows.map((r) => r.municipalityId)).size,
    unmatched,
  };
}
