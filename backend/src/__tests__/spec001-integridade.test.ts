/**
 * Regressões da spec 001 (integridade dos dados). Os payloads são recortes
 * de respostas reais de PNCP e SICONFI obtidas em 2026-12-22.
 */
jest.mock('../database/prisma', () => ({ prisma: {} }));

import {
  PncpAdapter, type PncpFetcher, belongsToMunicipality, collectionWindows, mapPncpContract, parseControlNumber, pncpItemUrl,
} from '../adapters/pncp.adapter';
import { createPacedClient, PNCP_CONCURRENCY } from '../lib/portal/pncp-client';
import { PortalError } from '../lib/portal/portal-error';
import { looksLikeCpf, publicDocument, redactForPublic } from '../lib/privacy';
import { requiredAccess } from '../modules/auth/rbac';
import { collectLatestRreo, entryKey, mapSiconfiEntry } from '../modules/integrations/siconfi.service';

const ARACAJU = { city: 'Aracaju', state: 'SE', ibgeCode: '2800308', cnpj: '13128780000100' };
const YEAR = Array.from({ length: 12 }, (_, i) => i + 1);

const rateLimited = () =>
  new PortalError({
    code: 'HTTP_429', message: 'Portal respondeu HTTP 429', portal: 'PNCP', endpoint: '/x',
    httpStatus: 429, durationMs: 1, attempt: 1, correlationId: 'c',
  });

describe('PNCP — só compras do município', () => {
  const purchase = (esferaId: string) => ({
    orgaoEntidade: { cnpj: '34841195000114', esferaId },
    unidadeOrgao: { codigoIbge: '2800308' },
  });

  it('descarta Estado e União com sede na capital', () => {
    expect(belongsToMunicipality(purchase('M'), ARACAJU)).toBe(true);
    for (const sphere of ['E', 'F', 'N', 'D']) expect(belongsToMunicipality(purchase(sphere), ARACAJU)).toBe(false);
  });

  it('aceita a esfera distrital só no Distrito Federal', () => {
    const df = { city: 'Brasília', state: 'DF', ibgeCode: '5300108' };
    const item = { orgaoEntidade: { esferaId: 'D' }, unidadeOrgao: { codigoIbge: '5300108' } };
    expect(belongsToMunicipality(item, df)).toBe(true);
  });
});

describe('PNCP — janelas, falhas parciais e limite de acesso', () => {
  it('agrupa meses seguidos em uma consulta', () => {
    expect(collectionWindows(2026, YEAR)).toMatchObject([{ dataInicial: '20260101', dataFinal: '20261231' }]);
    expect(collectionWindows(2026, [1, 2, 5]).map((w) => w.dataFinal)).toEqual(['20260228', '20260531']);
  });

  it('divide a janela quando a fonte não aguenta o ano inteiro', async () => {
    const windows: string[] = [];
    const fetcher: PncpFetcher = async ({ params }) => {
      if (params.codigoModalidadeContratacao !== 6) return null;
      windows.push(`${params.dataInicial}-${params.dataFinal}`);
      if (params.dataInicial === '20260101' && params.dataFinal === '20261231') throw new Error('timeout');
      return null;
    };
    const adapter = new PncpAdapter(fetcher);
    await adapter.collectProcurements(ARACAJU, { year: 2026, months: YEAR });
    expect(windows).toEqual(['20260101-20261231', '20260101-20260630', '20260701-20261231']);
    expect(adapter.warnings).toEqual([]);
  });

  it('declara a modalidade que falhou sem perder as outras', async () => {
    const adapter = new PncpAdapter(async ({ params }) => {
      if (params.codigoModalidadeContratacao === 8) throw new Error('HTTP 500');
      return null;
    });
    await adapter.collectProcurements(ARACAJU, { year: 2026, months: [3] });
    expect(adapter.warnings).toHaveLength(1);
    expect(adapter.warnings[0]).toContain('modalidade 8');
  });

  it('para de consultar quando a fonte mantém o bloqueio 429', async () => {
    let calls = 0;
    const adapter = new PncpAdapter(async () => {
      if (++calls > 2) throw rateLimited();
      return null;
    });
    await adapter.collectProcurements(ARACAJU, { year: 2026, months: YEAR });
    expect(calls).toBeLessThanOrEqual(2 + PNCP_CONCURRENCY); // só termina o que já estava no ar
    expect(adapter.warnings[0]).toContain('limitou o acesso');
  });

  it('se tudo falha, o erro sobe em vez de virar "nenhum registro"', async () => {
    const adapter = new PncpAdapter(async () => { throw new Error('fora do ar'); });
    await expect(adapter.collectProcurements(ARACAJU, { year: 2026, months: [1] })).rejects.toThrow('fora do ar');
  });

  it('cliente espaça as chamadas e a pausa do 429 vale para todas', async () => {
    const waits: number[] = [];
    let failures = 1;
    const get = createPacedClient(
      async ({ url }, beforeSend) => {
        await beforeSend();
        if (failures-- > 0) throw rateLimited();
        return url;
      },
      { intervalMs: 2_000, waits: [45_000], wait: async (ms: number) => { waits.push(ms); } }
    );
    await expect(get({ url: 'a' })).resolves.toBe('a');
    expect(waits[0]).toBeGreaterThan(44_000);
    await expect(get({ url: 'b' })).resolves.toBe('b');
    expect(waits[1]).toBeGreaterThan(45_000);
  });
});

describe('PNCP — velocidade', () => {
  const waits: number[] = [];
  const wait = async (ms: number) => { waits.push(ms); };
  beforeEach(() => { waits.length = 0; });

  it('resposta em cache não espera o ritmo', async () => {
    const get = createPacedClient(async ({ url }) => url, { intervalMs: 2_500, wait });
    await Promise.all(['a', 'b', 'c'].map((url) => get({ url })));
    expect(waits).toEqual([]);
  });

  it('chamadas simultâneas respeitam o teto e o intervalo', async () => {
    let active = 0;
    let peak = 0;
    const get = createPacedClient(async ({ url }, beforeSend) => {
      await beforeSend();
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return url;
    }, { concurrency: 2, intervalMs: 2_500, wait });
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((url) => get({ url })));
    expect(peak).toBe(2);
    expect(waits).toHaveLength(4);
  });
});

describe('PNCP — contratos e proveniência', () => {
  it('monta o link público a partir do número de controle', () => {
    expect(parseControlNumber('PNCP:10319517000100-1-000004/2026')).toMatchObject({ cnpj: '10319517000100', kind: 'purchase', year: 2026, sequence: 4 });
    expect(pncpItemUrl('13131982000100-2-000007/2025')).toBe('https://pncp.gov.br/app/contratos/13131982000100/2025/7');
    expect(parseControlNumber('CT-1')).toBeNull();
  });

  it('contrato de receita não é gasto e a categoria não vira situação', () => {
    const contract = mapPncpContract({
      numeroControlePNCP: '13131982000100-2-000001/2026', objetoContrato: 'Cessão da folha', receita: true,
      categoriaProcesso: { id: 8, nome: 'Serviços' },
    });
    expect(contract?.isRevenue).toBe(true);
    expect(contract?.status).not.toBe('Serviços');
  });
});

describe('SICONFI', () => {
  it('funções do RREO Anexo 02 não colidem apesar do mesmo cod_conta', () => {
    const row = (conta: string, rotulo: string) =>
      entryKey(mapSiconfiEntry({ anexo: 'RREO-Anexo 02', cod_conta: 'RREO2TotalDespesas', conta, rotulo, coluna: 'DESPESAS LIQUIDADAS ATÉ O BIMESTRE (d)', valor: 1 }) as unknown as Record<string, unknown>);
    expect(new Set([
      row('Saúde', 'Total das Despesas Exceto Intra-Orçamentárias'),
      row('Educação', 'Total das Despesas Exceto Intra-Orçamentárias'),
      row('Saúde', 'Total das Despesas Intra-Orçamentárias'),
    ]).size).toBe(3);
  });

  it('recua até o último bimestre publicado', async () => {
    const collect = jest.fn(async ({ period }: { period?: number }) => ({
      reportId: period === 4 ? 'r' : null, entries: period === 4 ? 10 : 0, changes: 0, sourceUrl: '',
    }));
    const result = await collectLatestRreo({ municipalityId: 'm', ibgeCode: '2805604', year: 2026, fromPeriod: 6 }, collect as never);
    expect(result?.period).toBe(4);
    expect(collect).toHaveBeenCalledTimes(3);
  });
});

describe('privacidade (LGPD)', () => {
  it('mascara CPF, mantém CNPJ e remove o registro bruto', () => {
    const collectedAt = new Date();
    const out = redactForPublic({
      collectedAt,
      items: [
        { supplier: { document: '52998224725' }, rawData: { cpf: '52998224725' } },
        { supplier: { document: '10319517000100' }, object: 'Contratação de FULANO CPF 529.982.247-25' },
      ],
    });
    expect(JSON.stringify(out)).not.toMatch(/52998224725|529\.982/);
    expect(out.items[0]).not.toHaveProperty('rawData');
    expect(out.items[1].supplier.document).toBe('10319517000100');
    expect(out.collectedAt).toBe(collectedAt);
  });

  it('não aceita CPF como termo de busca', () => {
    expect(looksLikeCpf('529.982.247-25')).toBe(true);
    expect(looksLikeCpf('10319517000100')).toBe(false);
    expect(publicDocument('***.982.247-**')).toBe('***.982.247-**');
  });

  it('API do cidadão é de leitura pública; escrita não', () => {
    expect(requiredAccess('GET', '/api/citizen/municipalities/2805604')).toBe('public');
    expect(requiredAccess('POST', '/api/citizen/municipalities/2805604')).not.toBe('public');
  });
});
