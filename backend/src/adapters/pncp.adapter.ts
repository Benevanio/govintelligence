import { portalHttp } from '../lib/portal/portal-http-client';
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
 *       &uf=SE&municipioIbge=2805604&pagina=1&tamanhoPagina=50
 *   GET /contratos?dataInicial=YYYYMMDD&dataFinal=YYYYMMDD
 *       &uf=SE&municipioIbge=2805604&pagina=1&tamanhoPagina=50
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
const PORTAL_NAME = 'PNCP';
const PAGE_SIZE = 50; // máximo documentado da API de consulta
const MAX_PAGES = 200; // trava de segurança por janela mensal (200*50=10k registros)

/** Assinatura mínima de busca, injetável para teste sem rede. */
export type PncpFetcher = (args: {
  url: string;
  params: Record<string, string | number | undefined>;
  correlationId?: string;
  signal?: AbortSignal;
}) => Promise<unknown>;

const defaultFetcher: PncpFetcher = async ({ url, params, correlationId, signal }) => {
  const response = await portalHttp.get({
    portal: PORTAL_NAME,
    url,
    params,
    headers: { Accept: 'application/json' },
    correlationId,
    signal,
  });
  return JSON.parse(response.data) as unknown;
};

export class PncpAdapter implements PortalAdapter {
  name = 'PncpAdapter';

  constructor(private readonly fetcher: PncpFetcher = defaultFetcher) {}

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
      rateLimit: { requestsPerSecond: 1, delayMs: 1000 },
      notes:
        'API pública de consulta do PNCP, sem chave. Requer ibgeCode do município ' +
        'para filtrar; sem ele, filtra só por UF (muito mais registros).',
    };
  }

  async collectProcurements(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<ProcurementData[]> {
    const results: ProcurementData[] = [];
    for (const window of monthWindows(options.year, options.months)) {
      const items = await this.fetchAllPages(
        '/contratacoes/publicacao',
        municipality,
        window,
        options
      );
      for (const item of items) {
        const mapped = mapPncpProcurement(item, window);
        if (mapped) results.push(mapped);
      }
    }
    return dedupeByExternalId(results);
  }

  async collectContracts(
    municipality: MunicipalityRef,
    options: CollectionOptions
  ): Promise<ContractData[]> {
    const results: ContractData[] = [];
    for (const window of monthWindows(options.year, options.months)) {
      const items = await this.fetchAllPages('/contratos', municipality, window, options);
      for (const item of items) {
        const mapped = mapPncpContract(item);
        if (mapped) results.push(mapped);
      }
    }
    return dedupeByExternalId(results);
  }

  /** PNCP não publica pagamentos/empenhos municipais. */
  async collectPayments(
    _municipality: MunicipalityRef,
    _options: CollectionOptions
  ): Promise<PaymentData[]> {
    return [];
  }

  private async fetchAllPages(
    path: string,
    municipality: MunicipalityRef,
    window: { dataInicial: string; dataFinal: string },
    options: CollectionOptions
  ): Promise<Array<Record<string, unknown>>> {
    const items: Array<Record<string, unknown>> = [];
    let page = 1;
    let totalPages = 1;

    while (page <= totalPages && page <= MAX_PAGES) {
      const payload = await this.fetcher({
        url: `${PNCP_BASE_URL}${path}`,
        params: {
          dataInicial: window.dataInicial,
          dataFinal: window.dataFinal,
          uf: municipality.state || undefined,
          municipioIbge: municipality.ibgeCode || undefined,
          pagina: page,
          tamanhoPagina: PAGE_SIZE,
        },
        correlationId: options.correlationId,
        signal: options.signal,
      });

      const envelope = parseEnvelope(payload);
      items.push(...envelope.items);
      totalPages = envelope.totalPages;
      if (envelope.items.length === 0) break;
      page += 1;
    }

    if (totalPages > MAX_PAGES) {
      console.warn(
        `[PNCP_TRUNCATED] endpoint=${path} janela=${window.dataInicial}-${window.dataFinal} ` +
          `totalPaginas=${totalPages} limite=${MAX_PAGES} — refine a janela de coleta.`
      );
    }

    return items;
  }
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
    sourceUrl: str(item.linkSistemaOrigem) ?? pncpItemUrl(controlNumber),
    externalId: controlNumber ? `PNCP:${controlNumber}` : undefined,
    rawData: item,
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
    sourceUrl: pncpItemUrl(controlNumber),
    externalId: controlNumber ? `PNCP:${controlNumber}` : undefined,
    rawData: item,
  };
}

function contractStatus(item: Record<string, unknown>, endDate?: Date): string | undefined {
  const raw =
    str(item.situacaoContratoNome) ?? str(item.situacao) ?? nestedStr(item, 'categoriaProcesso', 'nome');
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
    4: 'CP', // Concorrência presencial (legado) / conforme tabela vigente
    5: 'CE', // Concorrência eletrônica
    6: 'PE', // Pregão eletrônico
    7: 'PP', // Pregão presencial
    8: 'DL', // Dispensa
    9: 'IN', // Inexigibilidade
    10: 'MI', // Manifestação de interesse
    11: 'PQ', // Pré-qualificação
    12: 'CR', // Credenciamento
    13: 'LP', // Leilão presencial
  };
  return id !== undefined ? byId[id] : undefined;
}

function pncpItemUrl(controlNumber?: string): string | undefined {
  if (!controlNumber) return undefined;
  return `https://pncp.gov.br/app/editais/${encodeURIComponent(controlNumber)}`;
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
