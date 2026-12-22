/** Regras da spec 002 (experiência do cidadão), com valores reais publicados. */
jest.mock('../database/prisma', () => ({ prisma: {} }));

import { deflateRawSync } from 'node:zlib';
import { readZipEntry } from '../lib/remote-zip';
import { classifyAsset } from '../modules/assets/asset-classifier';
import { themeAvailability } from '../modules/citizen/citizen.service';
import { buildYears, spendingFromDca, spendingFromRreo, type FiscalLine } from '../modules/citizen/spending';
import { areaCode } from '../modules/citizen/vocabulary';
import { probeOfficialSites } from '../modules/territorial/discovery';
import { parseElected, parseMunicipalityCodes } from '../modules/officials/tse.service';

describe('classificação de veículos, máquinas e equipamentos', () => {
  const cases: Array<{ text: string; nature: string | null; type?: string }> = [
    { text: 'AQUISIÇÃO DE VEÍCULOS TIPO AMBULÂNCIA PARA O FUNDO MUNICIPAL DE SAÚDE', nature: 'acquisition', type: 'ambulancia' },
    { text: 'Aquisição de retroescavadeira 0km', nature: 'acquisition', type: 'retroescavadeira' },
    { text: 'Aquisição de ônibus escolar com pneus reserva', nature: 'acquisition', type: 'onibus' },
    { text: 'LOCAÇÃO DE VEÍCULOS TIPO ÔNIBUS E VAN, com manutenção e combustível por conta da contratada', nature: 'rental', type: 'onibus' },
    { text: 'Aquisição parcelada de combustíveis para a frota municipal', nature: 'fuel', type: 'combustivel' },
    { text: 'FORNECIMENTO PARCELADO DE COMBUSTÍVEL PARA A FROTA DE VEÍCULOS LOCADOS E PRÓPRIOS', nature: 'fuel', type: 'combustivel' },
    { text: 'Locação de imóvel para funcionamento da garagem da frota dos veículos da prefeitura', nature: null },
    { text: 'Manutenção preventiva e corretiva de veículos e máquinas pesadas', nature: 'maintenance' },
    { text: 'Aquisição de pneus para os veículos da frota', nature: 'maintenance' },
    { text: 'Alienação de veículos inservíveis', nature: 'disposal' },
    { text: 'FACILITIES EM MANUTENÇÃO DE EDIFICAÇÕES E EQUIPAMENTOS PÚBLICOS', nature: null },
    { text: 'Aquisição de merenda escolar', nature: null },
    { text: 'Conserto de máquina de costura', nature: null },
    { text: 'Contratação de show artístico', nature: null },
  ];
  it.each(cases)('$text → $nature', ({ text, nature, type }) => {
    const found = classifyAsset(text);
    expect(found?.nature ?? null).toBe(nature);
    if (type) expect(found?.assetType).toBe(type);
  });

  it('leilão é venda de bem, não compra', () => {
    expect(classifyAsset('Veículos diversos', 'Leilão - Eletrônico')?.nature).toBe('disposal');
  });
});

const line = (annex: string, account: string, column: string, value: number, accountCode = 'X', label = ''): FiscalLine =>
  ({ annex, account, column, value, accountCode, label });
const report = (type: string, year: number, period: number | null, lines: FiscalLine[]) =>
  ({ type, year, period, lines, sourceUrl: 'https://apidatalake.tesouro.gov.br', collectedAt: null });

describe('gastos declarados ao Tesouro', () => {
  const E = 'DCA-Anexo I-E';
  const D = 'DCA-Anexo I-D';
  const dca = report('DCA', 2025, null, [
    line(E, 'Despesas Exceto Intraorçamentárias', 'Despesas Pagas', 100),
    line(E, 'Despesas Intraorçamentárias', 'Despesas Pagas', 9),
    line(E, '10 - Saúde', 'Despesas Pagas', 60),
    line(E, '10.301 - Atenção Básica', 'Despesas Pagas', 60),
    line(E, '12 - Educação', 'Despesas Pagas', 40),
    line(E, '12 - Educação', 'Despesas Empenhadas', 55),
    line(D, '3.1.00.00.00 - Pessoal', 'Despesas Pagas', 70, 'DO3.1.00.00.00.00'),
    line(D, '3.1.91.00.00 - Intra', 'Despesas Pagas', 9, 'DI3.1.91.00.00.00'),
    line(D, '3.3.00.00.00 - Outras', 'Despesas Pagas', 30, 'DO3.3.00.00.00.00'),
    line(D, '3.3.90.30.00 - Consumo', 'Despesas Pagas', 12, 'DO3.3.90.30.00.00'),
    line(D, '4.4.00.00.00 - Investimentos', 'Despesas Pagas', 9, 'DO4.4.00.00.00.00'),
    line(D, '4.4.90.52.00 - Equipamentos', 'Despesas Pagas', 9, 'DO4.4.90.52.00.00'),
  ]);

  it('não conta subfunção em dobro nem repasse interno', () => {
    const year = spendingFromDca(dca)!;
    expect(year.totals.paid).toBe(100);
    expect(year.areas.map((a) => [a.label, a.value, a.percent])).toEqual([['Saúde', 60, 60], ['Educação', 40, 40]]);
    expect(year.areas[0].children).toEqual([{ label: 'Atenção Básica', value: 60 }]);
  });

  it('grupos por tipo de gasto somam o total pago', () => {
    const year = spendingFromDca(dca)!;
    expect(year.natures!.reduce((s, n) => s + n.value, 0)).toBe(year.totals.paid);
    expect(year.equipment).toBe(9);
  });

  const rreo = (year: number, period: number) => report('RREO', year, period, [
    line('RREO-Anexo 01', 'DESPESAS', 'DESPESAS PAGAS ATÉ O BIMESTRE (j)', 50, 'DespesasExcetoIntraOrcamentarias'),
    line('RREO-Anexo 02', 'Saúde', 'DESPESAS LIQUIDADAS ATÉ O BIMESTRE (d)', 30, 'R', 'Total das Despesas Exceto Intra-Orçamentárias'),
    line('RREO-Anexo 02', 'Atenção Básica', 'DESPESAS LIQUIDADAS ATÉ O BIMESTRE (d)', 30, 'R', 'Total das Despesas Exceto Intra-Orçamentárias'),
    line('RREO-Anexo 02', 'Saúde', 'DESPESAS LIQUIDADAS ATÉ O BIMESTRE (d)', 5, 'R', 'Total das Despesas Intra-Orçamentárias'),
  ]);

  it('ano em andamento é declarado incompleto e usa o liquidado por área', () => {
    const year = spendingFromRreo(rreo(2026, 5))!;
    expect(year).toMatchObject({ complete: false, untilMonth: 10, areaStage: 'settled', totals: { paid: 50 } });
    expect(year.areas).toHaveLength(1);
    expect(year.areas[0].value).toBe(30);
  });

  it('contas anuais prevalecem sobre o bimestral; bimestre novo sobre o antigo', () => {
    const years = buildYears([dca, rreo(2025, 6), rreo(2026, 5), rreo(2026, 4)]);
    expect(years.map((y) => [y.year, y.untilMonth, y.totals.paid])).toEqual([[2026, 10, 50], [2025, 12, 100]]);
  });

  it('subfunção sem código não é confundida com função', () => {
    expect(areaCode('Saúde')).toBe('10');
    expect(areaCode('Desporto e Lazer')).toBe('27');
    expect(areaCode('Atenção Básica')).toBeNull();
    expect(areaCode('10.301 - Atenção Básica')).toBeNull();
  });
});

describe('eleitos (TSE)', () => {
  const csv = [
    '"SG_UE";"NR_CPF_CANDIDATO";"DS_CARGO";"SQ_CANDIDATO";"NM_CANDIDATO";"NM_URNA_CANDIDATO";"SG_PARTIDO";"DT_ELEICAO";"NM_TIPO_ELEICAO";"DS_SIT_TOT_TURNO"',
    '"32115";"52998224725";"PREFEITO";"1";"PESSOA A";"A; A";"AAA";"06/10/2024";"ELEIÇÃO ORDINÁRIA";"ELEITO"',
    '"32115";"52998224725";"VEREADOR";"2";"PESSOA B";"B";"BBB";"06/10/2024";"ELEIÇÃO ORDINÁRIA";"ELEITO POR QP"',
    '"32115";"52998224725";"VEREADOR";"3";"PESSOA C";"C";"CCC";"06/10/2024";"ELEIÇÃO ORDINÁRIA";"SUPLENTE"',
    '"32115";"52998224725";"PREFEITO";"4";"PESSOA D";"D";"DDD";"06/10/2024";"ELEIÇÃO ORDINÁRIA";"NÃO ELEITO"',
  ].join('\r\n');

  it('só entra quem foi eleito e nenhum dado pessoal além do público', () => {
    const elected = parseElected(csv);
    expect(elected.map((e) => [e.office, e.ballotName])).toEqual([['prefeito', 'A; A'], ['vereador', 'B']]);
    expect(elected[0].electionDate?.toISOString()).toBe('2024-10-06T00:00:00.000Z');
    expect(JSON.stringify(elected)).not.toContain('52998224725');
  });

  it('liga o código do TSE ao do IBGE', () => {
    expect(parseMunicipalityCodes('"CD_MUNICIPIO_TSE";"CD_MUNICIPIO_IBGE"\n"1120";"1200013"').get('01120')).toBe('1200013');
  });

  it('lê um arquivo do ZIP remoto por faixas de bytes', async () => {
    const content = Buffer.from('conteúdo do arquivo', 'latin1');
    const data = deflateRawSync(content);
    const name = Buffer.from('b.csv');
    const local = Buffer.alloc(30);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt32LE(central.length + name.length, 12);
    end.writeUInt32LE(local.length + name.length + data.length, 16);
    const zip = Buffer.concat([local, name, data, central, name, end]);
    const reader = { size: async () => zip.length, read: async (a: number, b: number) => zip.subarray(a, b + 1) };
    expect((await readZipEntry(reader, (n) => n === 'b.csv'))?.toString('latin1')).toBe('conteúdo do arquivo');
    expect(await readZipEntry(reader, (n) => n === 'x.csv')).toBeNull();
  });
});

describe('site oficial do município', () => {
  const page = (finalUrl: string, html: string) => ({ finalUrl, html });

  it('aceita o domínio padrão só quando a página cita o município', async () => {
    const found = await probeOfficialSites('Porto da Folha', 'SE', async (url) =>
      url === 'https://portodafolha.se.gov.br/' ? page('https://portodafolha.se.gov.br/site', '<title>Prefeitura de Porto da Folha</title>') : null);
    expect(found).toMatchObject([{ kind: 'prefeitura_site', url: 'https://portodafolha.se.gov.br/' }]);
  });

  it('recusa redirecionamento para outro domínio e página genérica', async () => {
    expect(await probeOfficialSites('Porto da Folha', 'SE', async () => page('https://parking.example.com/', 'Porto da Folha'))).toEqual([]);
    expect(await probeOfficialSites('Porto da Folha', 'SE', async (url) => page(url, 'Em construção'))).toEqual([]);
  });
});

describe('disponibilidade do tema', () => {
  const theme = { key: 'c', label: 'C', records: 0, lastCollectedAt: null, source: null, step: 'collection' };
  const status = (step?: string, records = 0, extra = {}) =>
    themeAvailability({ ...theme, records, ...extra }, new Map(step ? [['collection', { status: step, detail: 'd' }]] : [])).status;

  it('diferencia não coletado, falha da fonte, não publicado e sem base nacional', () => {
    expect(status()).toBe('not_collected');
    expect(status('running')).toBe('not_collected');
    expect(status('failed')).toBe('source_error');
    expect(status('done')).toBe('not_published');
    expect(status('done', 3)).toBe('available');
    expect(status(undefined, 0, { step: undefined, noSourceReason: 'x' })).toBe('no_national_source');
  });
});
