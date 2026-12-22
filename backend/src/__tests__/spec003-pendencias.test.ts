jest.mock('../database/prisma', () => ({ prisma: {} }));

import { belongsToMunicipality } from '../adapters/pncp.adapter';
import { parseHtml, textOf } from '../lib/html';
import { redactForPublic } from '../lib/privacy';
import { revenueFields } from '../lib/revenue';
import { isStateCompany } from '../lib/state-organ';
import { currentElected } from '../modules/citizen/citizen.service';
import { parseSanctions } from '../modules/intelligence/sanctions.service';

const ARACAJU = { city: 'Aracaju', state: 'SE', ibgeCode: '2800308', cnpj: '13128780000100' };

describe('estatais estaduais declaradas como municipais', () => {
  it.each([
    'COMPANHIA DE SANEAMENTO DE SERGIPE - DESO',
    'Banco do Estado de Sergipe S.A.',
  ])('%s não é gasto de Aracaju', (name) => {
    expect(isStateCompany(name, ARACAJU)).toBe(true);
    expect(belongsToMunicipality({
      orgaoEntidade: { cnpj: '13018171000190', esferaId: 'M', razaoSocial: name }, unidadeOrgao: { codigoIbge: '2800308' },
    }, ARACAJU)).toBe(false);
  });

  it.each([
    'MUNICIPIO DE ARACAJU', 'EMPRESA MUNICIPAL DE SERVIÇOS URBANOS', 'FUNDO MUNICIPAL DE SAUDE',
    'FUNDAÇÃO DE BENEFICÊNCIA HOSPITAL DE CIRURGIA-FBHC', 'CAMARA MUNICIPAL DE ARACAJU - ESTADO DE SERGIPE',
  ])('%s continua', (name) => expect(isStateCompany(name, ARACAJU)).toBe(false));

  it('nome igual ao do estado e a preposição "para" não confundem', () => {
    expect(isStateCompany('COMPANHIA DE ENGENHARIA DE TRAFEGO DE SAO PAULO', { city: 'São Paulo', state: 'SP' })).toBe(false);
    expect(isStateCompany('EMPRESA PARA DESENVOLVIMENTO URBANO', { city: 'Belém', state: 'PA' })).toBe(false);
  });
});

describe('eleição suplementar', () => {
  it('mostra só a chapa mais recente e mantém os vereadores', () => {
    const at = (d: string) => new Date(d);
    const shown = currentElected([
      { id: 'antigo', office: 'prefeito', electionDate: at('2024-10-06') },
      { id: 'vice-antigo', office: 'vice_prefeito', electionDate: at('2024-10-06') },
      { id: 'novo', office: 'prefeito', electionDate: at('2026-12-06') },
      { id: 'vereador', office: 'vereador', electionDate: at('2024-10-06') },
    ]);
    expect(shown.map((o) => o.id)).toEqual(['novo', 'vereador']);
  });
});

describe('sanções da CGU', () => {
  const header = '"CÓDIGO DA SANÇÃO";"TIPO DE PESSOA";"CPF OU CNPJ DO SANCIONADO";"NOME DO SANCIONADO";"CATEGORIA DA SANÇÃO";"DATA INÍCIO SANÇÃO";"DATA FINAL SANÇÃO";"ABRAGÊNCIA DA SANÇÃO";"ÓRGÃO SANCIONADOR"';
  it('lê empresas e nunca guarda pessoa física', () => {
    const rows = parseSanctions([
      header,
      '"77570";"J";"09450311000127";"EMPRESA; COM PONTO E VÍRGULA";"Impedimento";"23/03/2016";"";"Sem Informação";"UFNT"',
      '"1";"F";"52998224725";"PESSOA";"Impedimento";"23/03/2016";"";"";"X"',
    ].join('\r\n'), 'CEIS');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ document: '09450311000127', name: 'EMPRESA; COM PONTO E VÍRGULA', startDate: new Date('2016-03-23T00:00:00Z'), endDate: undefined });
  });
});

describe('CPF dentro do nome', () => {
  it('mascara o CPF da razão social de MEI e preserva outros números', () => {
    const out = redactForPublic({
      name: 'FULANO DE TAL 52998224725', description: 'Processo 12345678901', externalId: '52998224725', cnpj: '10319517000100',
    });
    expect(out).toEqual({
      name: 'FULANO DE TAL ***.982.247-**', description: 'Processo 12345678901', externalId: '52998224725', cnpj: '10319517000100',
    });
  });
});

describe('leitor de HTML', () => {
  it('decodifica entidades e ignora script', () => {
    const root = parseHtml('<table><tr><td>Preg&atilde;o  1</td></tr></table><script>alert(1)</script>');
    expect(textOf(root.querySelector('td'))).toBe('Pregão 1');
    expect(textOf(root)).not.toContain('alert');
  });
});

describe('dinheiro que o município recebe', () => {
  it.each([
    'CHAMAMENTO PÚBLICO TEM POR OBJETO A CAPTAÇÃO DE RECURSOS FINANCEIROS POR MEIO DA AQUISIÇÃO DE COTAS DE PATROCÍNIO',
    'CREDENCIAMENTO DE EMPRESAS PÚBLICAS E PRIVADAS PARA AQUISIÇÃO DE COTAS DE PATROCÍNIO PARA O FORRÓ CAJU 2025',
    'Contratação de instituição financeira para explorar, com exclusividade, a gestão da folha de pagamento',
    'PERMISSÃO ONEROSA DE ÁREAS PÚBLICAS EM PRAÇAS E QUIOSQUES DE ALVENARIA',
    '[LICITANET] - Constitui objeto da presente licitação a alienação, por lotes, de bens móveis inservíveis',
  ])('entra: %s', (object) => {
    expect(revenueFields({ object })).toEqual({ isRevenue: true, revenueBasis: 'text' });
  });

  it.each([
    'CONTRATAÇÃO DE PATROCÍNIO DA EXPO VERÃO 2027',
    'AQUISIÇÃO DE COTAS DE PATROCÍNIO DO CONGRESSO DE MUNICÍPIOS',
    'CONTRATAÇÃO DE LEILOEIRO OFICIAL PARA CONDUÇÃO DE LEILÕES PÚBLICOS PARA ALIENAÇÃO ONEROSA DE BENS MÓVEIS',
    'PRESTAÇÃO DE SERVIÇOS PELO BANESE DE ARRECADAÇÃO DE MULTAS',
    'CONTRATAÇÃO DE EMPRESA PARA CONCESSÃO DE LICENÇA DE USO DE SISTEMA',
    'Contratação de serviços financeiros como folha de pagamento',
  ])('sai: %s', (object) => {
    expect(revenueFields({ object })).toEqual({ isRevenue: false, revenueBasis: null });
  });

  it('a marcação da fonte e a modalidade leilão também valem', () => {
    expect(revenueFields({ object: 'Serviços', isRevenue: true }).revenueBasis).toBe('source');
    expect(revenueFields({ object: 'Veículos', modality: 'Leilão - Eletrônico' }).isRevenue).toBe(true);
  });
});
