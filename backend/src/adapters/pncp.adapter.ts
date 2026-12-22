import { createHash } from 'node:crypto';
import { isStateCompany } from '../lib/state-organ';
import { isRateLimited, PNCP_CONCURRENCY, pncpGet } from '../lib/portal/pncp-client';
import {
  CollectionOptions,
  ContractData,
  MunicipalityRef,
  PaymentData,
  PortalAdapter,
  PortalCapabilities,
  ProcurementData,
} from './portal.adapter.interface';

/**
 * Adapter do PNCP — Portal Nacional de Contratações Públicas.
 *
 * Fonte primária nacional para licitações/contratações e contratos de
 * TODOS os entes (União, estados e municípios), criada pela Lei
 * 14.133/2021. A API de consulta é pública e não exige chave:
 *
 *   Base: https://pncp.gov.br/api/consulta/v1
 *   GET /contratacoes/publicacao?dataInicial=YYYYMMDD&dataFinal=YYYYMMDD
 *       &codigoModalidadeContratacao=6&codigoMunicipioIbge=2805604&pagina=1
 *   GET /contratos?dataInicial=YYYYMMDD&dataFinal=YYYYMMDD
 *       &cnpjOrgao=13131982000100&pagina=1&tamanhoPagina=50
 *
 * VALIDADO AO VIVO em 2026-12-12 (Porto da Folha/SE, IBGE 2805604):
 * - codigoModalidadeContratacao é OBRIGATÓRIO em /contratacoes/publicacao
 *   (sem ele a API responde 403) — por isso varremos as modalidades 1-13.
 * - O filtro de município é codigoMunicipioIbge (não municipioIbge).
 * - /contratos IGNORA uf/municipioIbge e devolve o Brasil inteiro
 *   (247.903 registros na validação): o filtro correto é cnpjOrgao, e ele
 *   é obrigatório aqui — sem CNPJ do município não coletamos contratos.
 * - codigoMunicipioIbge é o LOCAL da unidade compradora, não o ente: em
 *   capitais devolve compras do Estado e da União. Só orgaoEntidade.esferaId
 *   municipal entra (validado em Aracaju, 2026-12-22).
 * - O período máximo por consulta é de 365 dias (422 acima disso).
 * - Janela sem registros responde 204 (corpo vazio), não envelope vazio.
 * - CNPJ real da Prefeitura de Porto da Folha: 13.131.982/0001-00
 *   (71 contratos em 2026 com esse filtro).
 *
 * tamanhoPagina máximo documentado: 50. A resposta é um envelope
 * { data: [...], totalRegistros, totalPaginas, numeroPagina, ... }.
 *
 * Incertezas documentadas (não inventar):
 * - Os nomes de campo seguem o manual das APIs de consulta do PNCP
 *   (numeroControlePNCP, objetoCompra, valorTotalEstimado etc.), mas o
 *   payload pode variar entre versões/órgãos; por isso o mapeamento é
 *   defensivo, aceita aliases conhecidos e guarda o registro bruto
 *   inteiro em rawData (camada bronze) para reprocessamento.
 * - Nem todo município publica tudo no PNCP, e contratos antigos
 *   (pré-Lei 14.133) podem não estar lá. Por isso o PNCP complementa —
 *   não substitui — o portal municipal. Ver docs/ARQUITETURA-DADOS.md.
 * - Pagamentos/empenhos NÃO estão no PNCP: collectPayments retorna [].
 *   Folha de servidores também não: ver collectServants no portal
 *   municipal/TCE.
 */

export const PNCP_BASE_URL = 'https://pncp.gov.br/api/consulta/v1';
const PAGE_SIZE = 50; // máximo documentado da API de consulta
const MAX_PAGES = 200; // trava de segurança por janela mensal (200*50=10k registros)

/** Assinatura mínima de busca, injetável para teste sem rede. */
export type PncpFetcher = (args: {
  url: string;
  params: Record<string, string | number | undefined>;
  correlationId?: string;
  signal?: AbortSignal;
}) => Promise<unknown>;

export class PncpAdapter implements PortalAdapter {
  name = 'PncpAdapter';

  /** Partes da última coleta que a fonte não entregou. */
  readonly warnings: string[] = [];

  constructor(private readonly fetcher: PncpFetcher = pncpGet) {}

  canHandle(url: string): boolean {
    return url.includes('pncp.gov.br');
  }

  async discover(): Promise<PortalCapabilities> {
    return {
      type: 'api',
      hasApi: true,
      hasScraping: false,
      hasExport: false,
      exportFormats: ['json'],
      endpoints: [
        { type: 'procurements', url: `${PNCP_BASE_URL}/contratacoes/publicacao` },
        { type: 'contracts', url: `${PNCP_BASE_URL}/contratos` },
      ],
      rateLimit: { requestsPerSecond: 0.5, delayMs: 2000 },
      notes:
        'API pública de consulta do PNCP, sem chave, validada ao vivo em 2026-12-12. ' +
        'Contratações exigem codigoModalidadeContratacao + codigoMunicipioIbge; ' +
        'contratos exigem cnpjOrgao (uf/municipioIbge são ignorados pela API).',
    };
  }

  async collectProcurements(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<ProcurementData[]> {
    if (!municipality.ibgeCode) {
      throw new Error(
        'PNCP: ibgeCode do município é obrigatório para coletar contratações ' +
          '(sem codigoMunicipioIbge a coleta contaminaria o município com dados de outros entes).'
      );
    }
    const ibgeCode = municipality.ibgeCode;
    const results: ProcurementData[] = [];
    const queries = collectionWindows(options.year, options.months).flatMap((window) =>
      PNCP_MODALITIES.map((modality) => ({ window, modality }))
    );
    await this.runQueries(
      queries,
      ({ modality, window }) => `modalidade ${modality}, ${window.dataInicial}-${window.dataFinal}`,
      async ({ modality, window }) => {
        const items = await this.fetchWindow(
          '/contratacoes/publicacao',
          { codigoModalidadeContratacao: modality, codigoMunicipioIbge: ibgeCode },
          window,
          options
        );
        for (const item of items) {
          if (!belongsToMunicipality(item, municipality)) continue; // anti-contaminação
          const mapped = mapPncpProcurement(item);
          if (mapped) results.push(mapped);
        }
      }
    );
    return dedupeByExternalId(results);
  }

  async collectContracts(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<ContractData[]> {
    const cnpjs = [
      ...new Set(
        [municipality.cnpj, ...(municipality.organCnpjs ?? [])]
          .map((cnpj) => digitsOnly(cnpj ?? undefined))
          .filter((cnpj): cnpj is string => !!cnpj)
      ),
    ];
    if (cnpjs.length === 0) {
      throw new Error(
        'PNCP: cnpj do órgão/município é obrigatório para coletar contratos — ' +
          '/contratos ignora uf/municipioIbge e retornaria contratos do Brasil inteiro.'
      );
    }
    const results: ContractData[] = [];
    const queries = collectionWindows(options.year, options.months).flatMap((window) =>
      cnpjs.map((cnpjOrgao) => ({ window, cnpjOrgao }))
    );
    await this.runQueries(
      queries,
      ({ cnpjOrgao }) => `contratos do órgão ${cnpjOrgao}`,
      async ({ cnpjOrgao, window }) => {
        const items = await this.fetchWindow('/contratos', { cnpjOrgao }, window, options);
        for (const item of items) {
          if (!belongsToMunicipality(item, municipality)) continue; // anti-contaminação
          const mapped = mapPncpContract(item);
          if (mapped) results.push(mapped);
        }
      }
    );
    return dedupeByExternalId(results);
  }

  /** PNCP não publica pagamentos/empenhos municipais. */
  async collectPayments(
    _municipality: MunicipalityRef,
    _options: CollectionOptions
  ): Promise<PaymentData[]> {
    return [];
  }

  /**
   * Falha de uma consulta não descarta as outras: vira aviso declarado. Se
   * nenhuma respondeu, a fonte está indisponível e o erro sobe.
   */
  private async runQueries<T>(
    queries: T[],
    describe: (query: T) => string,
    run: (query: T) => Promise<void>
  ): Promise<void> {
    const pending = [...queries];
    let failures = 0;
    let blocked = 0;
    let lastError: unknown;
    const worker = async () => {
      for (let query = pending.shift(); query !== undefined; query = pending.shift()) {
        try {
          await run(query);
        } catch (err) {
          lastError = err;
          failures++;
          if (isRateLimited(err)) {
            // A fonte segue bloqueando depois das esperas: insistir só prolonga.
            blocked += 1 + pending.length;
            failures += pending.length;
            pending.length = 0;
          } else {
            this.warnings.push(`${describe(query)}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
    };
    await Promise.all(Array.from({ length: PNCP_CONCURRENCY }, worker));
    if (blocked > 0) this.warnings.push(`PNCP limitou o acesso; ${blocked} de ${queries.length} consultas não feitas`);
    if (failures > 0 && failures === queries.length) throw lastError;
  }

  /** Busca a janela inteira; se a fonte não aguentar, divide ao meio até 1 mês. */
  private async fetchWindow(
    path: string,
    params: Record<string, string | number>,
    window: CollectionWindow,
    options: CollectionOptions
  ): Promise<Array<Record<string, unknown>>> {
    try {
      return await this.fetchAllPages(
        path,
        { dataInicial: window.dataInicial, dataFinal: window.dataFinal, ...params },
        options
      );
    } catch (err) {
      if (window.months.length <= 1 || isRateLimited(err)) throw err;
      const middle = Math.ceil(window.months.length / 2);
      const first = await this.fetchWindow(path, params, toWindow(window.year, window.months.slice(0, middle)), options);
      const second = await this.fetchWindow(path, params, toWindow(window.year, window.months.slice(middle)), options);
      return [...first, ...second];
    }
  }

  private async fetchAllPages(
    path: string,
    baseParams: Record<string, string | number>,
    options: CollectionOptions
  ): Promise<Array<Record<string, unknown>>> {
    const items: Array<Record<string, unknown>> = [];
    let page = 1;
    let totalPages = 1;

    while (page <= totalPages && page <= MAX_PAGES) {
      const payload = await this.fetcher({
        url: `${PNCP_BASE_URL}${path}`,
        params: { ...baseParams, pagina: page, tamanhoPagina: PAGE_SIZE },
        correlationId: options.correlationId,
        signal: options.signal,
      });

      if (payload === null) break; // 204: janela sem registros
      const envelope = parseEnvelope(payload);
      items.push(...envelope.items);
      totalPages = envelope.totalPages;
      if (envelope.items.length === 0) break;
      page += 1;
    }

    if (totalPages > MAX_PAGES) {
      this.warnings.push(
        `${path}: ${totalPages} páginas na fonte, coletadas ${MAX_PAGES} (${JSON.stringify(baseParams)})`
      );
    }

    return items;
  }
}

/** Tabela de domínio oficial: GET https://pncp.gov.br/api/pncp/v1/modalidades */
export const PNCP_MODALITIES = [
  6, 8, 9, 4, 7, 5, 12, 1, 13, 2, 3, 10, 11, 14, 15, 16, 17, 18, 19, 20,
];

/**
 * Anti-contaminação: só aceita registro cujo órgão/município bate com o
 * município coletado (codigoIbge da unidade OU CNPJ do órgão). Registro sem
 * nenhuma dessas chaves é descartado — melhor perder um registro duvidoso
 * do que atribuir gasto de outro ente a este município.
 */
export function belongsToMunicipality(
  item: Record<string, unknown>,
  municipality: MunicipalityRef
): boolean {
  const sphere = nestedStr(item, 'orgaoEntidade', 'esferaId');
  if (sphere && sphere !== 'M' && !(sphere === 'D' && municipality.state === 'DF')) return false;
  if (isStateCompany(nestedStr(item, 'orgaoEntidade', 'razaoSocial'), municipality)) return false;
  const itemIbge =
    nestedStr(item, 'unidadeOrgao', 'codigoIbge') ?? str(item.codigoMunicipioIbge);
  if (itemIbge && municipality.ibgeCode) return itemIbge === municipality.ibgeCode;
  const itemCnpj = digitsOnly(nestedStr(item, 'orgaoEntidade', 'cnpj'));
  const municipalityCnpj = digitsOnly(municipality.cnpj ?? undefined);
  if (itemCnpj && municipalityCnpj) return itemCnpj === municipalityCnpj;
  return false;
}

export interface CollectionWindow {
  year: number;
  months: number[];
  dataInicial: string;
  dataFinal: string;
}

function toWindow(year: number, months: number[]): CollectionWindow {
  const windows = monthWindows(year, months);
  return {
    year,
    months,
    dataInicial: windows[0].dataInicial,
    dataFinal: windows[windows.length - 1].dataFinal,
  };
}

/** Agrupa meses seguidos: uma consulta por ano em vez de doze. */
export function collectionWindows(year: number, months: number[]): CollectionWindow[] {
  const groups: number[][] = [];
  for (const { month } of monthWindows(year, months)) {
    const last = groups[groups.length - 1];
    if (last && last[last.length - 1] === month - 1) last.push(month);
    else groups.push([month]);
  }
  return groups.map((group) => toWindow(year, group));
}

/** Janelas mensais [primeiro dia, último dia] no formato YYYYMMDD da API. */
export function monthWindows(
  year: number,
  months: number[]
): Array<{ year: number; month: number; dataInicial: string; dataFinal: string }> {
  const valid = [...new Set(months)].filter((m) => m >= 1 && m <= 12).sort((a, b) => a - b);
  return valid.map((month) => {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    return {
      year,
      month,
      dataInicial: `${year}${mm}01`,
      dataFinal: `${year}${mm}${String(lastDay).padStart(2, '0')}`,
    };
  });
}

export function parseEnvelope(payload: unknown): {
  items: Array<Record<string, unknown>>;
  totalPages: number;
  totalRecords?: number;
} {
  if (Array.isArray(payload)) {
    return { items: payload.filter(isRecord), totalPages: 1, totalRecords: payload.length };
  }
  if (isRecord(payload)) {
    const data = payload.data;
    const items = Array.isArray(data) ? data.filter(isRecord) : [];
    const totalPages = toNumber(payload.totalPaginas) ?? 1;
    return { items, totalPages: Math.max(1, totalPages), totalRecords: toNumber(payload.totalRegistros) };
  }
  return { items: [], totalPages: 1 };
}

export function mapPncpProcurement(
  item: Record<string, unknown>,
  window?: { year: number; month: number }
): ProcurementData | null {
  const controlNumber = str(item.numeroControlePNCP) ?? str(item.numeroControlePncp);
  const object = str(item.objetoCompra) ?? str(item.objeto);
  if (!controlNumber && !object) return null;

  const publicationDate = toDate(item.dataPublicacaoPncp ?? item.dataPublicacao);
  const organ =
    nestedStr(item, 'orgaoEntidade', 'razaoSocial') ??
    nestedStr(item, 'unidadeOrgao', 'nomeUnidade') ??
    str(item.orgaoEntidadeNome);

  return {
    processNumber:
      str(item.numeroCompra) ?? str(item.processo) ?? controlNumber ?? undefined,
    year: toNumber(item.anoCompra) ?? publicationDate?.getUTCFullYear() ?? window?.year,
    month: publicationDate ? publicationDate.getUTCMonth() + 1 : window?.month,
    modality: str(item.modalidadeNome) ?? str(item.modalidade),
    modalityCode: modalityCode(item),
    organ,
    object,
    publicationDate,
    biddingDate: toDate(item.dataAberturaProposta ?? item.dataEncerramentoProposta),
    status: str(item.situacaoCompraNome) ?? str(item.situacaoCompra) ?? str(item.situacao),
    estimatedValue: toNumber(item.valorTotalEstimado),
    awardedValue: toNumber(item.valorTotalHomologado),
    sourceUrl: pncpItemUrl(controlNumber) ?? str(item.linkSistemaOrigem),
    externalId: controlNumber ? `PNCP:${controlNumber}` : undefined,
    rawData: item,
    collectionMethod: PNCP_METHOD,
    contentHash: contentHash(item),
  };
}

export function mapPncpContract(item: Record<string, unknown>): ContractData | null {
  const controlNumber = str(item.numeroControlePNCP) ?? str(item.numeroControlePncp);
  const object = str(item.objetoContrato) ?? str(item.objeto);
  if (!controlNumber && !object) return null;

  const organ =
    nestedStr(item, 'orgaoEntidade', 'razaoSocial') ??
    nestedStr(item, 'unidadeOrgao', 'nomeUnidade') ??
    str(item.orgaoEntidadeNome);
  const endDate = toDate(item.dataVigenciaFim ?? item.dataFimVigencia);
  const purchase = str(item.numeroControlePncpCompra) ?? str(item.numeroControlePNCPCompra);

  return {
    contractNumber:
      str(item.numeroContratoEmpenho) ?? str(item.numeroContrato) ?? controlNumber ?? undefined,
    supplierName: str(item.nomeRazaoSocialFornecedor) ?? str(item.nomeFornecedor),
    supplierDocument: digitsOnly(str(item.niFornecedor) ?? str(item.cnpjFornecedor)),
    organ,
    object,
    initialValue: toNumber(item.valorInicial),
    currentValue: toNumber(item.valorGlobal) ?? toNumber(item.valorAcumulado),
    startDate: toDate(item.dataVigenciaInicio ?? item.dataInicioVigencia ?? item.dataAssinatura),
    endDate,
    status: contractStatus(item, endDate),
    isRevenue: item.receita === true,
    procurementExternalId: purchase ? `PNCP:${purchase}` : undefined,
    sourceUrl: pncpItemUrl(controlNumber),
    externalId: controlNumber ? `PNCP:${controlNumber}` : undefined,
    rawData: item,
    collectionMethod: PNCP_METHOD,
    contentHash: contentHash(item),
  };
}

function contractStatus(item: Record<string, unknown>, endDate?: Date): string | undefined {
  const raw = str(item.situacaoContratoNome) ?? str(item.situacao);
  if (raw) return raw;
  if (endDate) return endDate.getTime() < Date.now() ? 'expired' : 'active';
  return undefined;
}

function modalityCode(item: Record<string, unknown>): string | undefined {
  const id = toNumber(item.modalidadeId);
  // Códigos de modalidade do PNCP (tabela de domínio do manual de consultas).
  const byId: Record<number, string> = {
    1: 'LE', // Leilão eletrônico
    2: 'DI', // Diálogo competitivo
    3: 'CC', // Concurso
    4: 'CE', // Concorrência eletrônica
    5: 'CP', // Concorrência presencial
    6: 'PE', // Pregão eletrônico
    7: 'PP', // Pregão presencial
    8: 'DL', // Dispensa
    9: 'IN', // Inexigibilidade
    10: 'MI', // Manifestação de interesse
    11: 'PQ', // Pré-qualificação
    12: 'CR', // Credenciamento
    13: 'LP', // Leilão presencial
    14: 'IL', // Inaplicabilidade da licitação
    15: 'CH', // Chamada pública
  };
  return id !== undefined ? byId[id] : undefined;
}

export interface PncpControl {
  cnpj: string;
  kind: 'purchase' | 'contract';
  year: number;
  sequence: number;
}

/** CNPJ(14)-{1 compra | 2 contrato}-SEQUENCIAL/ANO */
export function parseControlNumber(controlNumber?: string | null): PncpControl | null {
  const match = /^(\d{14})-([12])-(\d+)\/(\d{4})$/.exec(controlNumber?.replace(/^PNCP:/, '') ?? '');
  if (!match) return null;
  return {
    cnpj: match[1],
    kind: match[2] === '1' ? 'purchase' : 'contract',
    year: Number(match[4]),
    sequence: Number(match[3]),
  };
}

/** Página pública do registro no PNCP. */
export function pncpItemUrl(controlNumber?: string): string | undefined {
  const control = parseControlNumber(controlNumber);
  if (!control) return undefined;
  const section = control.kind === 'purchase' ? 'editais' : 'contratos';
  return `https://pncp.gov.br/app/${section}/${control.cnpj}/${control.year}/${control.sequence}`;
}

const PNCP_METHOD = 'api_pncp';

function contentHash(item: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(item)).digest('hex');
}

function dedupeByExternalId<T extends { externalId?: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (!item.externalId) return true;
    if (seen.has(item.externalId)) return false;
    seen.add(item.externalId);
    return true;
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === 'number') return String(value);
  return undefined;
}

function nestedStr(
  item: Record<string, unknown>,
  key: string,
  subKey: string
): string | undefined {
  const nested = item[key];
  return isRecord(nested) ? str(nested[subKey]) : undefined;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const normalized = value.includes(',')
      ? value.replace(/\./g, '').replace(',', '.')
      : value;
    const parsed = Number.parseFloat(normalized);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function toDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value.trim().length === 0) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function digitsOnly(value?: string): string | undefined {
  if (!value) return undefined;
  const digits = value.replace(/\D/g, '');
  return digits.length > 0 ? digits : undefined;
}
