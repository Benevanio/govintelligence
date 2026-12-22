import {
  PncpAdapter,
  PncpFetcher,
  mapPncpContract,
  mapPncpProcurement,
  monthWindows,
  parseEnvelope,
} from '../adapters/pncp.adapter';

/**
 * Fixtures no formato documentado da API de consulta do PNCP
 * (envelope { data, totalRegistros, totalPaginas, numeroPagina }).
 * Nenhum teste aqui acessa a rede: o fetcher é injetado.
 */

const contratacaoFixture = {
  numeroControlePNCP: '12345678000199-1-000042/2026',
  orgaoEntidade: { cnpj: '12345678000199', razaoSocial: 'Prefeitura Municipal de Exemplo' },
  unidadeOrgao: {
    codigoUnidade: '001',
    nomeUnidade: 'Secretaria de Administração',
    ufSigla: 'SE',
    municipioNome: 'Porto da Folha',
    codigoIbge: '2805604',
  },
  anoCompra: 2026,
  sequencialCompra: 42,
  numeroCompra: '042/2026',
  processo: 'PROC-2026-042',
  objetoCompra: 'Aquisição de material de expediente',
  modalidadeId: 6,
  modalidadeNome: 'Pregão - Eletrônico',
  situacaoCompraNome: 'Divulgada no PNCP',
  valorTotalEstimado: 150000.5,
  valorTotalHomologado: null,
  dataPublicacaoPncp: '2026-03-10T09:00:00',
  dataAberturaProposta: '2026-03-25T09:00:00',
  linkSistemaOrigem: 'https://exemplo.gov.br/edital/42',
};

const contratoFixture = {
  numeroControlePNCP: '12345678000199-2-000007/2026',
  numeroControlePncpCompra: '12345678000199-1-000042/2026',
  numeroContratoEmpenho: 'CT-007/2026',
  orgaoEntidade: { cnpj: '12345678000199', razaoSocial: 'Prefeitura Municipal de Exemplo' },
  unidadeOrgao: { nomeUnidade: 'Secretaria de Administração', codigoIbge: '2805604' },
  nomeRazaoSocialFornecedor: 'Papelaria Exemplo LTDA',
  niFornecedor: '98.765.432/0001-10',
  objetoContrato: 'Fornecimento de material de expediente',
  valorInicial: 120000,
  valorGlobal: 135000.75,
  dataAssinatura: '2026-04-01',
  dataVigenciaInicio: '2026-04-02',
  dataVigenciaFim: '2027-04-01',
};

describe('mapPncpProcurement', () => {
  it('mapeia contratação do PNCP para ProcurementData', () => {
    const mapped = mapPncpProcurement(contratacaoFixture, { year: 2026, month: 3 });

    expect(mapped).not.toBeNull();
    expect(mapped?.externalId).toBe('PNCP:12345678000199-1-000042/2026');
    expect(mapped?.processNumber).toBe('042/2026');
    expect(mapped?.object).toBe('Aquisição de material de expediente');
    expect(mapped?.modality).toBe('Pregão - Eletrônico');
    expect(mapped?.modalityCode).toBe('PE');
    expect(mapped?.organ).toBe('Prefeitura Municipal de Exemplo');
    expect(mapped?.estimatedValue).toBe(150000.5);
    expect(mapped?.awardedValue).toBeUndefined();
    expect(mapped?.year).toBe(2026);
    expect(mapped?.month).toBe(3);
    expect(mapped?.sourceUrl).toBe('https://pncp.gov.br/app/editais/12345678000199/2026/42');
    expect(mapped?.rawData).toEqual(contratacaoFixture);
  });

  it('retorna null para registro sem número de controle e sem objeto', () => {
    expect(mapPncpProcurement({})).toBeNull();
  });
});

describe('mapPncpContract', () => {
  it('mapeia contrato do PNCP incluindo fornecedor', () => {
    const mapped = mapPncpContract(contratoFixture);

    expect(mapped).not.toBeNull();
    expect(mapped?.externalId).toBe('PNCP:12345678000199-2-000007/2026');
    expect(mapped?.contractNumber).toBe('CT-007/2026');
    expect(mapped?.supplierName).toBe('Papelaria Exemplo LTDA');
    expect(mapped?.supplierDocument).toBe('98765432000110');
    expect(mapped?.initialValue).toBe(120000);
    expect(mapped?.currentValue).toBe(135000.75);
    expect(mapped?.startDate?.toISOString()).toContain('2026-04-02');
    expect(mapped?.endDate?.toISOString()).toContain('2027-04-01');
    expect(mapped?.rawData).toEqual(contratoFixture);
  });
});

describe('parseEnvelope', () => {
  it('lê envelope paginado e lista pura', () => {
    expect(
      parseEnvelope({ data: [contratacaoFixture], totalPaginas: 3, totalRegistros: 120 })
    ).toEqual({ items: [contratacaoFixture], totalPages: 3, totalRecords: 120 });
    expect(parseEnvelope([contratoFixture]).totalPages).toBe(1);
    expect(parseEnvelope(null).items).toEqual([]);
  });
});

describe('monthWindows', () => {
  it('gera janelas YYYYMMDD com último dia correto, inclusive fevereiro bissexto', () => {
    expect(monthWindows(2026, [3, 2, 2, 13])).toEqual([
      { year: 2026, month: 2, dataInicial: '20260201', dataFinal: '20260228' },
      { year: 2026, month: 3, dataInicial: '20260301', dataFinal: '20260331' },
    ]);
    expect(monthWindows(2028, [2])[0].dataFinal).toBe('20280229');
  });
});

describe('PncpAdapter (fetcher injetado, sem rede)', () => {
  it('varre modalidades com codigoMunicipioIbge, pagina e deduplica', async () => {
    const calls: Array<{ url: string; params: Record<string, unknown> }> = [];
    const fetcher: PncpFetcher = async ({ url, params }) => {
      calls.push({ url, params });
      if (params.codigoModalidadeContratacao !== 6) return null; // 204
      if (params.pagina === 1) {
        return { data: [contratacaoFixture], totalPaginas: 2, totalRegistros: 2 };
      }
      return { data: [contratacaoFixture], totalPaginas: 2, totalRegistros: 2 };
    };

    const adapter = new PncpAdapter(fetcher);
    const result = await adapter.collectProcurements(
      { city: 'Porto da Folha', state: 'SE', ibgeCode: '2805604', cnpj: '12345678000199' },
      { year: 2026, months: [3] }
    );

    expect(result).toHaveLength(1);
    const modalidade6 = calls.filter((c) => c.params.codigoModalidadeContratacao === 6);
    expect(modalidade6).toHaveLength(2);
    expect(modalidade6[0].url).toBe('https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao');
    expect(modalidade6[0].params).toMatchObject({
      dataInicial: '20260301',
      dataFinal: '20260331',
      codigoModalidadeContratacao: 6,
      codigoMunicipioIbge: '2805604',
      pagina: 1,
      tamanhoPagina: 50,
    });
  });

  it('coleta contratos via /contratos com cnpjOrgao e payments retorna vazio', async () => {
    const fetcher: PncpFetcher = async ({ url, params }) => {
      expect(url).toBe('https://pncp.gov.br/api/consulta/v1/contratos');
      expect(params.cnpjOrgao).toBe('12345678000199');
      return { data: [contratoFixture], totalPaginas: 1, totalRegistros: 1 };
    };

    const adapter = new PncpAdapter(fetcher);
    const contracts = await adapter.collectContracts(
      { city: 'Porto da Folha', state: 'SE', ibgeCode: '2805604', cnpj: '12.345.678/0001-99' },
      { year: 2026, months: [4] }
    );

    expect(contracts).toHaveLength(1);
    expect(contracts[0].supplierName).toBe('Papelaria Exemplo LTDA');
    await expect(
      adapter.collectPayments(
        { city: 'Porto da Folha', state: 'SE', ibgeCode: '2805604' },
        { year: 2026, months: [4] }
      )
    ).resolves.toEqual([]);
  });

  it('canHandle reconhece apenas URLs do PNCP', () => {
    const adapter = new PncpAdapter(async () => ({}));
    expect(adapter.canHandle('https://pncp.gov.br/app/editais')).toBe(true);
    expect(adapter.canHandle('https://portodafolha.se.gov.br/portal')).toBe(false);
  });
});
