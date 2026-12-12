/**
 * Fix fontes: catálogo nacional semeado sem RUN_SEED manual e scraper
 * público do Portal da Transparência (robots respeitado, dedup,
 * proveniência). Fixtures HTML rotuladas como exemplo de portal comum;
 * nenhum dado real é afirmado a partir delas.
 */
const upserts: Record<string, unknown>[] = [];

jest.mock('../database/prisma', () => ({
  prisma: {
    municipality: {
      findUnique: jest.fn(async () => ({
        id: 'mun-1', city: 'Porto da Folha', state: 'SE',
        transparencyPortalUrl: 'https://portodafolha.se.gov.br/portal/licitacoes',
        apiUrl: 'https://portodafolha.se.gov.br/portal',
      })),
    },
    territorialSource: {
      findMany: jest.fn(async () => []),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    municipalInstitution: { findMany: jest.fn(async () => []) },
    discoveredDocument: {
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => {
        upserts.push(create);
        return { id: 'doc-1', ...create };
      }),
    },
    documentVersion: {
      findFirst: jest.fn(async () => null),
      count: jest.fn(async () => 0),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
    procurement: {
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => create),
    },
    institution: { upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => ({ id: 'inst-1', ...create })) },
    apiCatalogEntry: {
      upsert: jest.fn(async ({ create }: { create: Record<string, unknown> }) => create),
      findMany: jest.fn(async () => [{ id: 'cat-1' }, { id: 'cat-2' }]),
    },
    collectionSchedule: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => data),
    },
  },
}));

import {
  classifySection, extractTableRows, extractSectionLinks, candidatePortalUrls,
  scrapeMunicipalitySources,
} from '../modules/scraping/transparency-scraper';
import { CATALOG_SEED, ensureCatalogSeeded } from '../modules/catalog/catalog.seed-data';

// Fixture rotulada: estrutura típica de portal municipal (tabela de licitações).
const PORTAL_HTML = `<html><body>
<nav><a href="/portal/licitacoes">Licitações</a><a href="/portal/contratos">Contratos</a>
<a href="/portal/folha-de-pagamento">Folha de pagamento</a><a href="/sobre">Sobre</a></nav>
<table><thead><tr><th>Processo</th><th>Objeto</th><th>Situação</th></tr></thead>
<tbody>
<tr><td>001/2026</td><td>Contratação de empresa para transporte escolar municipal</td><td>Homologada</td></tr>
<tr><td>002/2026</td><td>Aquisição de merenda escolar para a rede municipal</td><td>Aberta</td></tr>
</tbody></table></body></html>`;

const resolver = async () => ['93.184.216.34'];

function fakeFetch(robots: string, page: string): typeof fetch {
  return (async (input: string) => {
    const url = String(input);
    if (url.endsWith('/robots.txt')) {
      return new Response(robots, { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    return new Response(page, { status: 200, headers: { 'content-type': 'text/html' } });
  }) as typeof fetch;
}

describe('catálogo nacional', () => {
  it('PNCP, SICONFI e IBGE (localidades+agregados) operacionais com evidência', () => {
    const operational = CATALOG_SEED.filter((e) => e.entry.status === 'operational').map((e) => e.entry.slug);
    expect(operational).toEqual(expect.arrayContaining(['pncp-consulta', 'siconfi', 'ibge-localidades', 'ibge-agregados']));
    for (const { entry } of CATALOG_SEED.filter((e) => e.entry.status === 'operational')) {
      expect(entry.healthCheckUrl).toBeTruthy();
      expect(entry.validationEvidence).toBeTruthy();
    }
  });

  it('ensureCatalogSeeded agenda health check das operacionais (idempotente no boot)', async () => {
    const r = await ensureCatalogSeeded();
    expect(r.entries).toBe(CATALOG_SEED.length);
    expect(r.schedules).toBe(2);
  });
});

describe('scraper do portal da transparência', () => {
  it('classifica seções e extrai tabela/links do portal', () => {
    expect(classifySection('/portal/licitacoes')).toBe('licitacoes');
    expect(classifySection('Folha de pagamento dos servidores')).toBe('folha');
    expect(classifySection('/diario-oficial')).toBe('diario_oficial');
    expect(extractTableRows(PORTAL_HTML)).toHaveLength(2);
    const links = extractSectionLinks(PORTAL_HTML, 'https://portodafolha.se.gov.br/portal');
    expect(links.map((l) => l.section)).toEqual(expect.arrayContaining(['licitacoes', 'contratos', 'folha']));
  });

  it('candidatos só a partir de domínio oficial conhecido', () => {
    expect(candidatePortalUrls([null, 'https://exemplo.com/x'])).toEqual(['https://exemplo.com/x']);
    const urls = candidatePortalUrls(['https://portodafolha.se.gov.br/portal']);
    expect(urls).toContain('https://portodafolha.se.gov.br/transparencia');
    expect(urls).toContain('https://transparencia.portodafolha.se.gov.br/');
  });

  it('coleta registros com proveniência quando robots permite', async () => {
    const r = await scrapeMunicipalitySources('mun-1', {
      fetchFn: fakeFetch('User-agent: *\nAllow: /', PORTAL_HTML),
      resolver, delayMs: 0, maxPages: 3,
    });
    expect(r.totalRecords).toBeGreaterThan(0);
    expect(r.outcomes.some((o) => o.status === 'collected')).toBe(true);
    expect(upserts.length).toBeGreaterThan(0);
  });

  it('robots.txt bloqueando /portal/ vira status declarado, sem contorno', async () => {
    const r = await scrapeMunicipalitySources('mun-1', {
      fetchFn: fakeFetch('User-agent: *\nDisallow: /portal/', PORTAL_HTML),
      resolver, delayMs: 0, maxPages: 2,
    });
    expect(r.outcomes.some((o) => o.status === 'robots_blocked')).toBe(true);
    expect(r.detail).toContain('robots.txt');
  });
});
