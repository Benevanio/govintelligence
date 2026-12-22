/** API do cidadão e registros de bens, com banco e fontes simulados. */
type Args = { where: Record<string, any>; data?: any; create?: any; select?: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const records = new Map<string, Record<string, unknown>>();
let procurements: Array<Record<string, unknown>> = [];
let contracts: Array<Record<string, unknown>> = [];

const CITY = {
  id: 'mun-1', city: 'Porto da Folha', state: 'SE', ibgeCode: '2805604', population: 27345,
  populationYear: 2026, populationSource: 'IBGE', transparencyPortalUrl: null, stateRef: { name: 'Sergipe' },
};

jest.mock('../database/prisma', () => ({
  prisma: {
    municipality: {
      findFirst: jest.fn(async ({ where }: Args) => (where.ibgeCode === '2805604' || where.id === 'mun-1' ? CITY : null)),
    },
    fiscalReport: {
      findMany: jest.fn(async () => []),
      aggregate: jest.fn(async () => ({ _count: 0, _max: { collectedAt: null, updatedAt: null } })),
    },
    procurement: { findMany: jest.fn(async () => procurements) },
    contract: {
      findMany: jest.fn(async () => contracts),
      groupBy: jest.fn(async () => [
        { supplierId: 's1', _count: 1, _sum: { currentValue: 25 } },
        { supplierId: 's2', _count: 2, _sum: { currentValue: 75 } },
      ]),
      aggregate: jest.fn(async () => ({ _sum: { currentValue: 100 } })),
    },
    supplier: {
      findMany: jest.fn(async () => [
        { id: 's1', name: 'PESSOA FÍSICA', document: '52998224725' },
        { id: 's2', name: 'EMPRESA LTDA', document: '10319517000100' },
      ]),
    },
    supplierSanction: {
      findMany: jest.fn(async ({ where }: Args) => (where.document.in as string[]).map((document) => (
        { document, registry: 'CEIS', sanctionType: 'Impedimento', organ: 'CGU', startDate: null, endDate: null, sourceUrl: null, rawData: { scope: 'Nacional' } }))),
    },
    publicAssetRecord: {
      findMany: jest.fn(async () => [...records.values()].filter((r) => String(r.externalId).includes('#'))),
      upsert: jest.fn(async ({ where, create }: Args) => {
        records.set(where.municipalityId_externalId.externalId, create);
      }),
      deleteMany: jest.fn(async ({ where }: Args) => {
        for (const key of records.keys()) if (!where.externalId.notIn.includes(key)) records.delete(key);
      }),
    },
  },
}));

import { buildApp } from '../app';
import { syncAssetRecords } from '../modules/assets/assets.service';
import type { AuthStore } from '../modules/auth/auth.types';

const store: AuthStore = {
  findUserByEmail: async () => null, findUserById: async () => null, createSession: async () => undefined,
  findSession: async () => null, revokeSession: async () => undefined, recordAudit: async () => undefined,
};

describe('/api/citizen', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    app = await buildApp({ authStore: store, authSecret: 'test-secret-with-at-least-32-characters!!', logger: false });
  });
  afterAll(() => app.close());
  const get = (path: string) => app.inject({ method: 'GET', url: `/api/citizen/municipalities/${path}` });

  it('responde sem login; município desconhecido é 404', async () => {
    const ok = await get('2805604/spending');
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ years: [], selected: null, history: [] });
    expect((await get('9999999/spending')).statusCode).toBe(404);
    expect((await get("1' OR '1'='1/spending")).statusCode).toBe(404);
  });

  it('ordena fornecedores por valor e mascara CPF', async () => {
    const { items, totalValue } = (await get('2805604/suppliers')).json();
    expect(items.map((s: { name: string; percent: number }) => [s.name, s.percent])).toEqual([['EMPRESA LTDA', 75], ['PESSOA FÍSICA', 25]]);
    expect(items[0].document).toBe('10319517000100');
    expect(items[1].document).toBe('***.982.247-**');
    expect(totalValue).toBe(100);
    expect(items[0].sanctions).toMatchObject([{ registry: 'CEIS', scope: 'Nacional' }]);
    expect(items[1].sanctions).toEqual([]);
  });

  it('valida parâmetros e recusa busca por CPF', async () => {
    expect((await get('2805604/suppliers?limit=5000')).statusCode).toBe(400);
    expect((await get('2805604/spending?year=abc')).statusCode).toBe(400);
    expect((await get('2805604/assets?nature=drop')).statusCode).toBe(400);
    expect((await get('2805604/suppliers?search=529.982.247-25')).json().error).toBe('CPF_SEARCH_NOT_ALLOWED');
  });
});

describe('registros de veículos, máquinas e equipamentos', () => {
  const purchase = (n: number, object: string, extra = {}) => ({
    id: `p${n}`, externalId: `PNCP:10319517000100-1-00000${n}/2026`, object, organ: 'Fundo de Saúde', modality: 'Pregão',
    status: 'Divulgada no PNCP', estimatedValue: 300000, awardedValue: 279980, publicationDate: new Date('2026-02-01'),
    updatedAt: new Date('2026-02-02'), sourceUrl: 'https://pncp.gov.br/app/editais/x', rawData: { srp: false }, ...extra,
  });
  const fetcher = jest.fn(async ({ url }: { url: string }) =>
    url.endsWith('/resultados')
      ? [{ nomeRazaoSocialFornecedor: 'VEICULOS LTDA', quantidadeHomologada: 2, valorUnitarioHomologado: 139990, valorTotalHomologado: 279980 }]
      : [
          { numeroItem: 1, descricao: 'AMBULÂNCIA TIPO A', quantidade: 2, temResultado: true, situacaoCompraItemNome: 'Homologado' },
          { numeroItem: 2, descricao: 'AMBULÂNCIA TIPO D', quantidade: 1, temResultado: false, situacaoCompraItemNome: 'Fracassado' },
        ]
  );

  beforeEach(() => {
    records.clear();
    fetcher.mockClear();
    procurements = [];
    contracts = [];
  });

  it('guarda o item com resultado e descarta item fracassado e compra revogada', async () => {
    procurements = [
      purchase(4, 'Aquisição de ambulâncias'),
      purchase(5, 'Aquisição de trator', { status: 'Revogada' }),
      purchase(6, 'Locação de veículos'),
    ];
    contracts = [{ id: 'c1', externalId: 'PNCP:x-2-1/2026', object: 'Manutenção de veículos', supplier: { name: 'OFICINA' } }];
    expect(await syncAssetRecords('mun-1', fetcher as never)).toEqual({ records: 3, acquisitions: 1, withoutItems: 0 });
    expect([...records.values()].map((r) => r.nature).sort()).toEqual(['acquisition', 'maintenance', 'rental']);
    expect([...records.values()].find((r) => r.nature === 'acquisition')).toMatchObject({
      assetType: 'ambulancia', quantity: 2, unitValue: 139990, supplierName: 'VEICULOS LTDA', valueKind: 'awarded',
    });
  });

  it('segunda execução não duplica nem consulta de novo o que não mudou', async () => {
    procurements = [purchase(4, 'Aquisição de ambulâncias')];
    await syncAssetRecords('mun-1', fetcher as never);
    const calls = fetcher.mock.calls.length;
    await syncAssetRecords('mun-1', fetcher as never);
    expect(records.size).toBe(1);
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it('sem itens na fonte, mantém a licitação e declara a falta', async () => {
    procurements = [purchase(4, 'Aquisição de ambulâncias', { rawData: { srp: true } })];
    const result = await syncAssetRecords('mun-1', (async () => { throw new Error('HTTP 500'); }) as never);
    expect(result).toEqual({ records: 1, acquisitions: 1, withoutItems: 1 });
    expect([...records.values()][0]).toMatchObject({ isPriceRegistration: true, totalValue: 279980 });
  });
});
