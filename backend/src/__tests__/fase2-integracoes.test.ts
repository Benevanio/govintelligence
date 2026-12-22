jest.mock('../database/prisma', () => ({ prisma: {} }));

import {
  PNCP_MODALITIES,
  PncpAdapter,
  PncpFetcher,
  belongsToMunicipality,
} from '../adapters/pncp.adapter';
import { diffFields } from '../modules/change-events/change-events';
import { mapPayrollRow, maskCpf } from '../modules/imports/import.service';
import { mapIbgeMunicipality, parsePopulation } from '../modules/integrations/ibge.service';
import {
  mapSiconfiEntry,
  parseOrdsItems,
  siconfiReportParams,
} from '../modules/integrations/siconfi.service';
import { isDue, nextRunAfter } from '../modules/schedules/schedule.service';
import { requiredAccess } from '../modules/auth/rbac';

const PORTO = { city: 'Porto da Folha', state: 'SE', ibgeCode: '2805604', cnpj: '13.131.982/0001-00' };

const contratacao = {
  numeroControlePNCP: '13131982000100-1-000001/2026',
  orgaoEntidade: { cnpj: '13131982000100', razaoSocial: 'Prefeitura de Porto da Folha' },
  unidadeOrgao: { codigoIbge: '2805604', nomeUnidade: 'Secretaria de Administração' },
  objetoCompra: 'Aquisição de material',
  modalidadeId: 8,
  modalidadeNome: 'Dispensa',
  anoCompra: 2026,
};
const contaminada = {
  ...contratacao,
  numeroControlePNCP: '99999999000199-1-000002/2026',
  orgaoEntidade: { cnpj: '99999999000199', razaoSocial: 'Outro ente' },
  unidadeOrgao: { codigoIbge: '2800308', nomeUnidade: 'Aracaju' },
};

describe('PNCP corrigido (validação ao vivo 2026-12-12)', () => {
  it('varre todas as modalidades com codigoModalidadeContratacao e codigoMunicipioIbge, descarta contaminado e trata 204', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fetcher: PncpFetcher = async ({ params }) => {
      calls.push(params);
      if (params.codigoModalidadeContratacao === 8) {
        return { data: [contratacao, contaminada], totalPaginas: 1, totalRegistros: 2 };
      }
      return null; // 204 janela vazia
    };
    const result = await new PncpAdapter(fetcher).collectProcurements(PORTO, {
      year: 2026,
      months: [3],
    });
    expect(calls).toHaveLength(PNCP_MODALITIES.length);
    expect(calls[0]).toMatchObject({
      codigoModalidadeContratacao: 6,
      codigoMunicipioIbge: '2805604',
    });
    expect(calls[0]).not.toHaveProperty('municipioIbge');
    expect(result).toHaveLength(1);
    expect(result[0].externalId).toContain('13131982000100');
  });

  it('contratos exige cnpjOrgao e filtra por ele', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fetcher: PncpFetcher = async ({ params }) => {
      calls.push(params);
      return {
        data: [
          {
            numeroControlePNCP: '13131982000100-2-000007/2026',
            orgaoEntidade: { cnpj: '13131982000100', razaoSocial: 'Prefeitura' },
            unidadeOrgao: { codigoIbge: '2805604' },
            objetoContrato: 'Fornecimento',
            nomeRazaoSocialFornecedor: 'Fornecedor LTDA',
            niFornecedor: '98.765.432/0001-10',
            valorGlobal: 1000,
          },
        ],
        totalPaginas: 1,
        totalRegistros: 1,
      };
    };
    const contracts = await new PncpAdapter(fetcher).collectContracts(PORTO, {
      year: 2026,
      months: [4],
    });
    expect(calls[0]).toMatchObject({ cnpjOrgao: '13131982000100' });
    expect(contracts).toHaveLength(1);
    await expect(
      new PncpAdapter(fetcher).collectContracts(
        { city: 'X', state: 'SE', ibgeCode: '2805604' },
        { year: 2026, months: [4] }
      )
    ).rejects.toThrow(/cnpj/);
    await expect(
      new PncpAdapter(fetcher).collectProcurements(
        { city: 'X', state: 'SE' },
        { year: 2026, months: [4] }
      )
    ).rejects.toThrow(/ibgeCode/);
  });

  it('belongsToMunicipality exige IBGE ou CNPJ batendo', () => {
    expect(belongsToMunicipality(contratacao, PORTO)).toBe(true);
    expect(belongsToMunicipality(contaminada, PORTO)).toBe(false);
    expect(belongsToMunicipality({ objetoCompra: 'x' }, PORTO)).toBe(false);
  });
});

describe('SICONFI', () => {
  it('monta parâmetros RREO/RGF/DCA e exige período/poder', () => {
    expect(siconfiReportParams({ type: 'RREO', year: 2026, period: 5, ibgeCode: '2805604' })).toEqual({
      an_exercicio: 2026,
      id_ente: '2805604',
      nr_periodo: 5,
      co_tipo_demonstrativo: 'RREO',
    });
    expect(
      siconfiReportParams({ type: 'RGF', year: 2025, period: 3, power: 'E', ibgeCode: '2805604' })
    ).toMatchObject({ co_poder: 'E' });
    expect(() => siconfiReportParams({ type: 'RGF', year: 2025, period: 3, ibgeCode: '2805604' })).toThrow();
    expect(siconfiReportParams({ type: 'DCA', year: 2025, ibgeCode: '2805604' })).toEqual({
      an_exercicio: 2025,
      id_ente: '2805604',
    });
  });

  it('parseia envelope ORDS e mapeia entrada fiscal', () => {
    const item = {
      anexo: 'RREO-Anexo 01',
      cod_conta: 'ReceitasExcetoIntraOrcamentarias',
      conta: 'Receitas (exceto intraorçamentárias)',
      coluna: 'Até o Bimestre',
      rotulo: 'Padrão',
      valor: 1234567.89,
    };
    expect(parseOrdsItems({ items: [item], hasMore: false })).toEqual([item]);
    expect(parseOrdsItems(null)).toEqual([]);
    expect(mapSiconfiEntry(item)).toMatchObject({
      annex: 'RREO-Anexo 01',
      accountCode: 'ReceitasExcetoIntraOrcamentarias',
      value: 1234567.89,
    });
  });
});

describe('IBGE', () => {
  it('mapeia município e população (ano mais recente, ausência não é zero)', () => {
    expect(
      mapIbgeMunicipality({
        id: 2805604,
        nome: 'Porto da Folha',
        microrregiao: { mesorregiao: { UF: { sigla: 'SE' } } },
      })
    ).toMatchObject({ ibgeCode: '2805604', name: 'Porto da Folha', state: 'SE' });

    const payload = [
      {
        resultados: [
          { series: [{ serie: { '2025': '27200', '2026': '27345', '2027': '...' } }] },
        ],
      },
    ];
    expect(parsePopulation(payload)).toEqual({ population: 27345, year: 2026 });
    expect(parsePopulation(null)).toBeNull();
  });
});

describe('Folha por importação', () => {
  it('mascara CPF completo e preserva já mascarado', () => {
    expect(maskCpf('123.456.789-09')).toBe('***.456.789-**');
    expect(maskCpf('***.456.789-**')).toBe('***.456.789-**');
    expect(maskCpf('123')).toBeUndefined();
    expect(maskCpf('')).toBeUndefined();
  });

  it('mapeia linha válida com dedup determinístico e rejeita inválida', () => {
    const row = mapPayrollRow(
      {
        servantName: 'Maria Exemplo',
        servantDocument: '12345678909',
        registration: '1001',
        role: 'Professora',
        organ: 'Educação',
        competence: '03/2026',
        grossAmount: '5.000,00',
        deductionsAmount: '800,00',
        netAmount: '4.200,00',
      },
      'mun-1'
    );
    expect(row).toMatchObject({
      servantName: 'Maria Exemplo',
      documentMasked: '***.456.789-**',
      year: 2026,
      month: 3,
      grossAmount: 5000,
      netAmount: 4200,
    });
    const again = mapPayrollRow(
      { servantName: 'Maria Exemplo', registration: '1001', organ: 'Educação', year: 2026, month: 3 },
      'mun-1'
    );
    expect(again?.externalId).toBe(row?.externalId);
    expect(mapPayrollRow({ servantName: '', year: 2026, month: 3 }, 'mun-1')).toBeNull();
    expect(mapPayrollRow({ servantName: 'X', year: 2026, month: 13 }, 'mun-1')).toBeNull();
  });
});

describe('Agendamento e ChangeEvent', () => {
  it('vencimento respeita enabled, nextRunAt e claim ativo', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    expect(isDue({ enabled: true, nextRunAt: new Date('2026-12-12T11:00:00Z') }, now)).toBe(true);
    expect(isDue({ enabled: false, nextRunAt: new Date('2026-12-12T11:00:00Z') }, now)).toBe(false);
    expect(isDue({ enabled: true, nextRunAt: new Date('2026-12-12T13:00:00Z') }, now)).toBe(false);
    expect(
      isDue(
        { enabled: true, nextRunAt: new Date('2026-12-12T11:00:00Z'), claimedAt: new Date('2026-12-12T11:50:00Z') },
        now
      )
    ).toBe(false);
    expect(nextRunAfter(now, 60).toISOString()).toBe('2026-12-12T13:00:00.000Z');
    expect(() => nextRunAfter(now, 0)).toThrow();
  });

  it('diffFields detecta só divergência real (Decimal/número/data normalizados)', () => {
    const changes = diffFields(
      { status: 'active', currentValue: { toNumber: () => 1000 }, endDate: new Date('2027-01-01') },
      { status: 'expired', currentValue: 1000, endDate: new Date('2027-01-01'), object: undefined },
      ['status', 'currentValue', 'endDate', 'object']
    );
    expect(changes).toEqual([{ field: 'status', oldValue: 'active', newValue: 'expired' }]);
  });

  it('RBAC das rotas novas', () => {
    expect(requiredAccess('GET', '/api/integrations/fiscal')).toBe('public');
    expect(requiredAccess('GET', '/api/integrations/change-events')).toBe('public');
    expect(requiredAccess('POST', '/api/integrations/siconfi/collect')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('POST', '/api/integrations/ibge/collect')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('GET', '/api/schedules')).toEqual(['admin']);
    expect(requiredAccess('POST', '/api/schedules')).toEqual(['admin']);
  });
});
