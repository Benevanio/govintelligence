import {
  documentUrlHash,
  fetchDiscoveredDocument,
  googleCseProvider,
  normalizeDocumentUrl,
  parseManualResultsCsv,
  parseOsintTemplate,
  parseRobots,
  renderOsintQuery,
  robotsAllows,
} from '../modules/intelligence/osint';
import { diffLines, textHash } from '../modules/intelligence/documents';
import { correlate } from '../modules/intelligence/correlation';
import { mergeSearchHits, normalizeSearchQuery, parseSearchTypes } from '../modules/intelligence/search';
import { requiredAccess } from '../modules/auth/rbac';

describe('OSINT template', () => {
  it('aceita operadores e variáveis conhecidos', () => {
    const parsed = parseOsintTemplate('site:{{dominio}} edital {{municipio}} filetype:pdf after:2026-01-01');
    expect(parsed.operators.site).toBe('{{dominio}}');
    expect(parsed.operators.filetype).toBe('pdf');
    expect(parsed.variables).toEqual(['dominio', 'municipio']);
  });
  it('rejeita operador desconhecido, credencial e enumeração', () => {
    expect(() => parseOsintTemplate('cache:exemplo.com edital')).toThrow(/não permitido/);
    expect(() => parseOsintTemplate('site:exemplo.com password')).toThrow(/proibido/);
    expect(() => parseOsintTemplate('intitle:"index of" site:exemplo.com')).toThrow(/proibido/);
    expect(() => parseOsintTemplate('site:{{segredo}} edital')).toThrow(/desconhecida/);
  });
  it('renderiza sem permitir injeção de operador pela variável', () => {
    expect(renderOsintQuery('site:{{dominio}} {{municipio}}', { dominio: 'exemplo.gov.br', municipio: 'Porto da Folha' }))
      .toBe('site:exemplo.gov.br Porto da Folha');
    expect(renderOsintQuery('{{municipio}}', { municipio: 'x site:evil.com' })).toBe('x site evil.com');
    expect(() => renderOsintQuery('site:{{dominio}}', {})).toThrow(/sem valor/);
  });
});

describe('dedup de documento descoberto', () => {
  it('normaliza utm/fragmento/caixa e gera mesmo hash', () => {
    const a = 'HTTPS://Exemplo.gov.br/edital.pdf?utm_source=x&id=1#pagina';
    const b = 'https://exemplo.gov.br/edital.pdf?id=1';
    expect(normalizeDocumentUrl(a)).toBe(b);
    expect(documentUrlHash(a)).toBe(documentUrlHash(b));
  });
  it('importação manual CSV valida URL', () => {
    const results = parseManualResultsCsv('url,title\nhttps://exemplo.gov.br/a.pdf,Edital\n,ignorado');
    expect(results).toHaveLength(1);
    expect(() => parseManualResultsCsv('url\nfile:///etc/passwd')).toThrow(/Protocolo/);
  });
  it('provedor Google CSE sem chave declara indisponível', async () => {
    const provider = googleCseProvider('', '');
    expect(provider.available().ok).toBe(false);
    await expect(provider.search('edital', 5)).rejects.toThrow(/não configurado/);
  });
});

describe('robots.txt e fetch seguro', () => {
  it('respeita Disallow do agente específico e Allow mais longo', () => {
    const rules = parseRobots(
      'User-agent: *\nDisallow: /portal/\nAllow: /portal/publico/\n',
      'ObservatorioGastosPublicos/1.0'
    );
    expect(robotsAllows(rules, '/portal/licitacoes')).toBe(false);
    expect(robotsAllows(rules, '/portal/publico/edital.pdf')).toBe(true);
    expect(robotsAllows(rules, '/noticias')).toBe(true);
  });

  const publicResolver = async () => ['93.184.216.34'];

  it('bloqueia fetch proibido por robots', async () => {
    const fetchFn = (async (url: string) =>
      url.endsWith('/robots.txt')
        ? new Response('User-agent: *\nDisallow: /portal/', { status: 200 })
        : new Response('segredo', { status: 200, headers: { 'content-type': 'text/plain' } })) as typeof fetch;
    await expect(
      fetchDiscoveredDocument('https://exemplo.gov.br/portal/edital', {
        userAgent: 'ObservatorioGastosPublicos/1.0',
        fetchFn,
        resolver: publicResolver,
      })
    ).rejects.toMatchObject({ code: 'ROBOTS_BLOCKED' });
  });

  it('bloqueia SSRF para IP privado e content-type executável', async () => {
    await expect(
      fetchDiscoveredDocument('http://169.254.169.254/latest/meta-data', {
        userAgent: 'ObservatorioGastosPublicos/1.0',
        resolver: publicResolver,
      })
    ).rejects.toThrow(/não público|bloqueado/);

    const fetchFn = (async (url: string) =>
      url.endsWith('/robots.txt')
        ? new Response('', { status: 404 })
        : new Response('MZ', { status: 200, headers: { 'content-type': 'application/x-msdownload' } })) as typeof fetch;
    await expect(
      fetchDiscoveredDocument('https://exemplo.gov.br/programa.exe', {
        userAgent: 'ObservatorioGastosPublicos/1.0',
        fetchFn,
        resolver: publicResolver,
      })
    ).rejects.toThrow(/Content-type não permitido/);
  });

  it('extrai texto de HTML removendo script', async () => {
    const fetchFn = (async (url: string) =>
      url.endsWith('/robots.txt')
        ? new Response('', { status: 404 })
        : new Response('<html><body><script>alert(1)</script><p>Edital 01/2026</p></body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          })) as typeof fetch;
    const fetched = await fetchDiscoveredDocument('https://exemplo.gov.br/edital', {
      userAgent: 'ObservatorioGastosPublicos/1.0',
      fetchFn,
      resolver: publicResolver,
    });
    expect(fetched.extractedText).toContain('Edital 01/2026');
    expect(fetched.extractedText).not.toContain('alert');
    expect(fetched.contentHash).toHaveLength(64);
  });
});

describe('comparação de documentos', () => {
  it('diff por linhas com similaridade', () => {
    const diff = diffLines('a\nb\nc', 'a\nx\nc\nd');
    expect(diff.added).toEqual(['x', 'd']);
    expect(diff.removed).toEqual(['b']);
    expect(diff.unchangedCount).toBe(2);
    expect(diff.similarity).toBeCloseTo(0.5);
    expect(textHash('a')).not.toBe(textHash('b'));
  });
});

describe('motor de correlação', () => {
  const links = correlate({
    contracts: [
      {
        id: 'c1', procurementId: null, supplierId: 's1',
        externalId: 'PNCP:123-1-000001/2026', contractNumber: '01/2026',
        currentValue: 200_000, rawData: null,
      },
    ],
    procurements: [
      { id: 'p1', externalId: 'PNCP:123-1-000001/2026', processNumber: '001/2026', awardedValue: 100_000 },
    ],
    suppliers: [{ id: 's1', document: '12.345.678/0001-90' }],
    payments: [{ id: 'pay1', contractId: 'c1', supplierId: 's1', empenho: '2026NE0001' }],
    sanctions: [{ id: 'san1', registry: 'CEIS', document: '12345678000190' }],
    documents: [
      { id: 'd1', url: 'https://portodafolha.se.gov.br/edital.pdf', title: 'Edital', snippet: null, municipalityId: null },
    ],
    municipalities: [
      {
        id: 'm1', city: 'Porto da Folha', cnpj: '13.131.982/0001-00',
        transparencyPortalUrl: 'https://portodafolha.se.gov.br/portal/licitacoes',
      },
    ],
  });

  it('liga contrato-licitação por PNCP, fornecedor, pagamento, sanção e documento', () => {
    const relations = links.map((l) => l.relation);
    expect(relations).toContain('contract_procurement');
    expect(relations).toContain('contract_supplier');
    expect(relations).toContain('payment_contract');
    expect(relations).toContain('supplier_sanction');
    expect(relations).toContain('document_municipality');
    expect(links.find((l) => l.relation === 'contract_procurement')?.confidence).toBe(0.98);
  });

  it('divergência de valor vira evidência, não acusação, sem duplicar vínculo', () => {
    const divergence = links.filter((l) => l.relation === 'value_divergence');
    expect(divergence).toHaveLength(1);
    expect(String(divergence[0].evidence.note)).toMatch(/não é classificação de irregularidade/);
    const keys = links.map((l) => `${l.fromId}-${l.toId}-${l.relation}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('busca textual', () => {
  it('valida consulta e tipos, funde por rank com dedup', () => {
    expect(normalizeSearchQuery('  merenda   escolar ')).toBe('merenda escolar');
    expect(() => normalizeSearchQuery('a')).toThrow(/pelo menos 2/);
    expect(parseSearchTypes('contract,supplier')).toEqual(['contract', 'supplier']);
    expect(() => parseSearchTypes('senha')).toThrow(/inválido/);
    const hit = (id: string, rank: number) => ({
      type: 'contract' as const, id, title: id, snippet: null, sourceUrl: null, collectedAt: null, rank,
    });
    expect(mergeSearchHits([[hit('1', 0.5), hit('2', 0.9)], [hit('2', 0.9)]], 10).map((h) => h.id))
      .toEqual(['2', '1']);
  });

  it('RBAC: busca/documentos/grafo públicos, escrita analyst+, exclusão admin', () => {
    expect(requiredAccess('GET', '/api/search')).toBe('public');
    expect(requiredAccess('GET', '/api/intelligence/documents')).toBe('public');
    expect(requiredAccess('GET', '/api/intelligence/entities/contract/x/graph')).toBe('public');
    expect(requiredAccess('POST', '/api/intelligence/documents/x/fetch')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('POST', '/api/intelligence/correlations/recalculate')).toEqual(['admin', 'analyst']);
    expect(requiredAccess('DELETE', '/api/intelligence/osint/queries/x')).toEqual(['admin']);
    expect(requiredAccess('GET', '/api/intelligence/osint/queries')).toEqual(['admin', 'analyst']);
  });
});
