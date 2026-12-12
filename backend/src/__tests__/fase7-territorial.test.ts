/**
 * Seção 20 — Fase Final territorial.
 * Fixtures IBGE abaixo são respostas REAIS da API de Localidades coletadas
 * em 2026-12-12 (Porto da Folha/SE 2805604, Sergipe, Nordeste), rotuladas
 * como fixture — não são dados de produção nem cobertura simulada.
 */
jest.mock('../database/prisma', () => ({
  prisma: {
    municipality: { findUnique: jest.fn(), findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
    discoveredDocument: { findMany: jest.fn(async () => []) },
    changeEvent: { createMany: jest.fn(async () => ({ count: 0 })) },
  },
}));

import {
  parseMunicipalities,
  parseRegions,
  parseStates,
  parseTerritorialMunicipality,
  planTerritorialSync,
} from '../modules/territorial/ibge-territorial';
import { computeCoverage, type CoverageEvidence } from '../modules/territorial/coverage';
import {
  buildDiscoveryQueries,
  validateCandidate,
  DomainGuard,
} from '../modules/territorial/discovery';
import { isOfficialJudiciarySource, parseComarcaRows } from '../modules/territorial/comarcas';
import { requiredAccess } from '../modules/auth/rbac';

// Fixture real IBGE Localidades (2026-12-12): GET /municipios/2805604
const PORTO_DA_FOLHA = {
  id: 2805604,
  nome: 'Porto da Folha',
  microrregiao: {
    id: 28001,
    nome: 'Sergipana do Sertão do São Francisco',
    mesorregiao: {
      id: 2801,
      nome: 'Sertão Sergipano',
      UF: { id: 28, sigla: 'SE', nome: 'Sergipe', regiao: { id: 2, sigla: 'NE', nome: 'Nordeste' } },
    },
  },
  'regiao-imediata': {
    id: 280006,
    nome: 'Nossa Senhora da Glória',
    'regiao-intermediaria': {
      id: 2802,
      nome: 'Itabaiana',
      UF: { id: 28, sigla: 'SE', nome: 'Sergipe', regiao: { id: 2, sigla: 'NE', nome: 'Nordeste' } },
    },
  },
};

describe('IBGE territorial — parse da fonte oficial', () => {
  it('parseia município real com regiões imediata/intermediária e UF', () => {
    const m = parseTerritorialMunicipality(PORTO_DA_FOLHA);
    expect(m).toMatchObject({
      ibgeCode: '2805604',
      name: 'Porto da Folha',
      uf: 'SE',
      stateIbgeId: 28,
      regionIbgeId: 2,
      immediateRegionCode: '280006',
      immediateRegionName: 'Nossa Senhora da Glória',
      intermediateRegionCode: '2802',
      intermediateRegionName: 'Itabaiana',
      microregionName: 'Sergipana do Sertão do São Francisco',
      mesoregionName: 'Sertão Sergipano',
    });
    // Localidades não fornece coordenadas: nada é inventado no parse.
    expect(m).not.toHaveProperty('latitude');
  });

  it('parseia regiões/estados e descarta item sem UF', () => {
    expect(parseRegions([{ id: 2, sigla: 'NE', nome: 'Nordeste' }])).toHaveLength(1);
    expect(
      parseStates([{ id: 28, sigla: 'SE', nome: 'Sergipe', regiao: { id: 2, sigla: 'NE', nome: 'Nordeste' } }])
    ).toEqual([{ ibgeId: 28, uf: 'SE', name: 'Sergipe', regionIbgeId: 2 }]);
    expect(parseMunicipalities([{ id: 1, nome: 'Sem UF' }])).toHaveLength(0);
    expect(parseMunicipalities('não é array')).toHaveLength(0);
  });
});

describe('Reconciliação territorial — histórico preservado', () => {
  it('cria novo, detecta renomeação e preserva quem sumiu da fonte', () => {
    const incoming = parseMunicipalities([PORTO_DA_FOLHA]);
    const plan = planTerritorialSync(
      [
        { id: 'a', ibgeCode: '2805604', city: 'Porto da Folha Velho', state: 'SE', immediateRegionCode: '280006', intermediateRegionCode: '2802', territorialStatus: 'active' },
        { id: 'b', ibgeCode: '9999999', city: 'Extinto', state: 'SE', territorialStatus: 'active' },
      ],
      incoming
    );
    expect(plan.creates).toHaveLength(0);
    expect(plan.updates).toHaveLength(1);
    expect(plan.changes).toContainEqual(
      expect.objectContaining({ field: 'city', oldValue: 'Porto da Folha Velho', newValue: 'Porto da Folha' })
    );
    expect(plan.missingFromSource.map((m) => m.id)).toEqual(['b']);
    expect(plan.changes).toContainEqual(
      expect.objectContaining({ ibgeCode: '9999999', field: 'territorialStatus', newValue: 'not_in_source' })
    );
  });

  it('município novo entra como create; retorno à fonte reativa com histórico', () => {
    const incoming = parseMunicipalities([PORTO_DA_FOLHA]);
    const fresh = planTerritorialSync([], incoming);
    expect(fresh.creates).toHaveLength(1);
    const back = planTerritorialSync(
      [{ id: 'a', ibgeCode: '2805604', city: 'Porto da Folha', state: 'SE', immediateRegionCode: '280006', intermediateRegionCode: '2802', territorialStatus: 'not_in_source' }],
      incoming
    );
    expect(back.changes).toContainEqual(
      expect.objectContaining({ field: 'territorialStatus', oldValue: 'not_in_source', newValue: 'active' })
    );
  });
});

const BASE_EVIDENCE: CoverageEvidence = {
  territorialRegistered: false,
  prefeituraIdentified: false,
  camaraIdentified: false,
  transparencyIdentified: false,
  diarioIdentified: false,
  procurementsIdentified: false,
  contractsIdentified: false,
  apisIdentified: false,
  courtIdentified: false,
  districtIdentified: false,
  sourcesAvailable: 0,
  sourcesIntegrated: 0,
  sourcesWorking: 0,
  sourcesPendingValidation: 0,
  allSourcesUnavailable: false,
  sourceNonexistent: false,
};

describe('Matriz de cobertura — percentual comprovado, sem falsa cobertura', () => {
  it('sem cadastro nem fonte: não mapeado, 0%', () => {
    const r = computeCoverage(BASE_EVIDENCE);
    expect(r.status).toBe('not_mapped');
    expect(r.coveragePercent).toBe(0);
  });

  it('só cadastro IBGE: mapeado, percentual baixo, nunca monitorado', () => {
    const r = computeCoverage({ ...BASE_EVIDENCE, territorialRegistered: true });
    expect(r.status).toBe('mapped');
    expect(r.coveragePercent).toBe(10);
    expect(r.pending).toContain('Portal da transparência identificado');
  });

  it('fonte só descoberta: aguardando validação', () => {
    const r = computeCoverage({
      ...BASE_EVIDENCE, territorialRegistered: true,
      sourcesAvailable: 2, sourcesPendingValidation: 2,
    });
    expect(r.status).toBe('awaiting_validation');
  });

  it('fonte identificada sem integração: fonte identificada; com coleta tentada: em desenvolvimento', () => {
    const base = { ...BASE_EVIDENCE, territorialRegistered: true, sourcesAvailable: 1, transparencyIdentified: true };
    expect(computeCoverage(base).status).toBe('source_identified');
    expect(computeCoverage({ ...base, lastCollectionAt: new Date() }).status)
      .toBe('integration_in_development');
  });

  it('integrada e funcionando em coleta real: monitoramento operacional, 100% com tudo evidenciado', () => {
    const r = computeCoverage({
      territorialRegistered: true, prefeituraIdentified: true, camaraIdentified: true,
      transparencyIdentified: true, diarioIdentified: true, procurementsIdentified: true,
      contractsIdentified: true, apisIdentified: true, courtIdentified: true,
      districtIdentified: true, sourcesAvailable: 3, sourcesIntegrated: 2,
      sourcesWorking: 1, sourcesPendingValidation: 0,
      allSourcesUnavailable: false, sourceNonexistent: false,
    });
    expect(r.status).toBe('monitoring_operational');
    expect(r.coveragePercent).toBe(100);
    expect(r.pending).toHaveLength(0);
  });

  it('todas indisponíveis / inexistente com evidência', () => {
    expect(computeCoverage({
      ...BASE_EVIDENCE, territorialRegistered: true, sourcesAvailable: 1, allSourcesUnavailable: true,
    }).status).toBe('source_unavailable');
    expect(computeCoverage({
      ...BASE_EVIDENCE, territorialRegistered: true, sourceNonexistent: true,
    }).status).toBe('source_nonexistent');
  });
});

describe('Discovery — validação antes de marcar oficial', () => {
  it('gera dorks só de conteúdo público para cada fonte procurada', () => {
    const queries = buildDiscoveryQueries('Porto da Folha', 'SE');
    expect(queries.length).toBeGreaterThanOrEqual(13);
    expect(queries.every((q) => q.query.includes('site:gov.br'))).toBe(true);
    expect(queries.find((q) => q.kind === 'transparencia')?.query).toContain('Porto da Folha');
  });

  it('domínio oficial do município identifica; buscador genérico não', () => {
    const official = validateCandidate({
      url: 'https://portodafolha.se.gov.br/portal/transparencia',
      city: 'Porto da Folha', uf: 'SE',
    });
    expect(official.verdict).toBe('identified');

    const generic = validateCandidate({
      url: 'https://www.exemplo.com/porto-da-folha-transparencia',
      city: 'Porto da Folha', uf: 'SE',
    });
    expect(generic.verdict).not.toBe('identified');

    const otherCity = validateCandidate({
      url: 'https://aracaju.se.gov.br/transparencia',
      city: 'Porto da Folha', uf: 'SE',
    });
    expect(otherCity.verdict).toBe('pending_validation');

    expect(validateCandidate({ url: 'javascript:alert(1)', city: 'X', uf: 'SE' }).verdict)
      .toBe('rejected');
  });

  it('rate limit por domínio e circuit breaker', () => {
    const guard = new DomainGuard(1000, 2, 60_000);
    guard.recordHit('a.gov.br', 10_000);
    expect(guard.waitMs('a.gov.br', 10_400)).toBe(600);
    expect(guard.waitMs('b.gov.br', 10_400)).toBe(0);
    guard.recordFailure('a.gov.br', 10_000);
    expect(guard.circuitOpen('a.gov.br', 10_000)).toBe(false);
    guard.recordFailure('a.gov.br', 10_000);
    expect(guard.circuitOpen('a.gov.br', 20_000)).toBe(true);
    guard.recordSuccess('a.gov.br');
    expect(guard.circuitOpen('a.gov.br', 20_000)).toBe(false);
  });
});

describe('Comarcas — importação oficial M:N, sem inventar', () => {
  it('parseia CSV com vários municípios por comarca', () => {
    const csv = [
      'tribunal,comarca,uf,codigo_ibge,forum',
      'Tribunal de Justiça de Sergipe,Porto da Folha,SE,2805604,Fórum de Porto da Folha',
      'Tribunal de Justiça de Sergipe,Nossa Senhora da Glória,SE,"2804508;2805604",',
    ].join('\n');
    const rows = parseComarcaRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1].municipalityIbgeCodes).toEqual(['2804508', '2805604']);
  });

  it('descarta linha sem código IBGE válido e reconhece fonte oficial', () => {
    expect(parseComarcaRows([{ tribunal: 'TJ', comarca: 'X', uf: 'SE' }])).toHaveLength(0);
    expect(isOfficialJudiciarySource('https://www.tjse.jus.br/comarcas')).toBe(true);
    expect(isOfficialJudiciarySource('https://www.cnj.jus.br/dados')).toBe(true);
    expect(isOfficialJudiciarySource('https://exemplo.com/comarcas')).toBe(false);
  });
});

describe('RBAC territorial', () => {
  it('leitura pública, escrita analyst+', () => {
    expect(requiredAccess('GET', '/api/territorial/overview')).toBe('public');
    expect(requiredAccess('GET', '/api/territorial/municipalities')).toBe('public');
    expect(requiredAccess('POST', '/api/territorial/sync-ibge')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('POST', '/api/territorial/comarcas/import')).toEqual(['admin', 'analyst']);
  });
});
