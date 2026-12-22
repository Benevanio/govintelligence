import { prisma } from '../../database/prisma';

/**
 * Catálogo inicial de APIs governamentais.
 *
 * Regra inegociável: só entra como "operational" o que foi validado de
 * verdade, com evidência registrada. O resto entra como "unverified" ou
 * "candidate" até alguém validar documentação + conectividade.
 *
 * Validações desta rodada (2026-12-12):
 * - SICONFI: GET https://apidatalake.tesouro.gov.br/ords/siconfi/tt/entes
 *   respondeu JSON com a lista de entes (cod_ibge, ente, uf, esfera,
 *   populacao, cnpj). Operational.
 * - IBGE Localidades: documentação oficial em
 *   https://servicodados.ibge.gov.br/api/v1/localidades/ acessível, com
 *   endpoints de municípios/UF documentados. Operational (docs validadas;
 *   health check confirma o endpoint de dados em runtime).
 * - PNCP: VALIDADO ao vivo em 2026-12-12 com Porto da Folha (2805604):
 *   modalidade 6 → 200/2 registros, dispensa (8) em 2026 → 200/16,
 *   janela vazia → 204; /contratos com cnpjOrgao=13131982000100 →
 *   71 contratos em 2026. Operational. Armadilhas: codigoModalidade
 *   Contratacao obrigatório (403 sem), filtro codigoMunicipioIbge,
 *   /contratos ignora uf/municipioIbge (filtro correto: cnpjOrgao).
 * - Demais (CGU, dados.gov.br, TCU, TSE, Banco Central, Compras.gov.br,
 *   INEP, DATASUS, IPEA): "candidate", sem URL de health check presumida
 *   além da oficial conhecida; validar antes de usar.
 */

interface CatalogSeedEntry {
  institution: { slug: string; name: string; acronym?: string; sphere: string; officialUrl?: string };
  entry: {
    slug: string;
    name: string;
    description: string;
    officialUrl: string;
    documentationUrl?: string;
    healthCheckUrl?: string;
    authType: string;
    methods: string[];
    format: string;
    rateLimit?: string;
    updateFrequency?: string;
    version?: string;
    license?: string;
    classification: string;
    status: 'operational' | 'unverified' | 'candidate';
    validatedAt?: Date;
    validationEvidence?: string;
  };
}

const VALIDATED_AT = new Date('2026-12-12T13:07:00Z');

export const CATALOG_SEED: CatalogSeedEntry[] = [
  {
    institution: {
      slug: 'tesouro-nacional',
      name: 'Secretaria do Tesouro Nacional',
      acronym: 'STN',
      sphere: 'federal',
      officialUrl: 'https://www.gov.br/tesouronacional',
    },
    entry: {
      slug: 'siconfi',
      name: 'SICONFI — dados fiscais (RREO, RGF, DCA)',
      description:
        'Relatórios fiscais de estados e municípios por código IBGE: receita, despesa, pessoal, limites da LRF.',
      officialUrl: 'https://apidatalake.tesouro.gov.br/ords/siconfi/tt/',
      documentationUrl: 'https://apidatalake.tesouro.gov.br/docs/siconfi/',
      healthCheckUrl: 'https://apidatalake.tesouro.gov.br/ords/siconfi/tt/entes',
      authType: 'none',
      methods: ['GET'],
      format: 'json',
      updateFrequency: 'RREO bimestral, RGF quadrimestral, DCA anual',
      classification: 'fiscal',
      status: 'operational',
      validatedAt: VALIDATED_AT,
      validationEvidence:
        'GET /entes em 2026-12-12: 200, 5.598 entes (Porto da Folha pop. 27.348). RREO 2026 período 5 e DCA 2025 com itens reais; RGF 2025 período 3 com co_poder=E (despesa com pessoal).',
    },
  },
  {
    institution: {
      slug: 'ibge',
      name: 'Instituto Brasileiro de Geografia e Estatística',
      acronym: 'IBGE',
      sphere: 'federal',
      officialUrl: 'https://www.ibge.gov.br',
    },
    entry: {
      slug: 'ibge-localidades',
      name: 'IBGE — API de Localidades',
      description: 'Municípios, UFs, regiões e hierarquia territorial; código IBGE é a chave do dashboard.',
      officialUrl: 'https://servicodados.ibge.gov.br/api/v1/localidades/',
      documentationUrl: 'https://servicodados.ibge.gov.br/api/docs/localidades',
      healthCheckUrl: 'https://servicodados.ibge.gov.br/api/v1/localidades/estados/SE/municipios',
      authType: 'none',
      methods: ['GET'],
      format: 'json',
      version: 'v1',
      classification: 'localidades',
      status: 'operational',
      validatedAt: VALIDATED_AT,
      validationEvidence:
        'Localidades 200 em 2026-12-12; população via agregados 6579/variável 9324: Porto da Folha 27.345 hab. (2026).',
    },
  },
  {
    institution: {
      slug: 'ibge',
      name: 'Instituto Brasileiro de Geografia e Estatística',
      acronym: 'IBGE',
      sphere: 'federal',
      officialUrl: 'https://www.ibge.gov.br',
    },
    entry: {
      slug: 'ibge-agregados',
      name: 'IBGE — API de Agregados (população)',
      description: 'Estimativa populacional municipal (agregado 6579, variável 9324) para gasto per capita.',
      officialUrl: 'https://servicodados.ibge.gov.br/api/v3/agregados',
      documentationUrl: 'https://servicodados.ibge.gov.br/api/docs/agregados',
      healthCheckUrl:
        'https://servicodados.ibge.gov.br/api/v3/agregados/6579/periodos/-1/variaveis/9324?localidades=N6[2805604]',
      authType: 'none',
      methods: ['GET'],
      format: 'json',
      version: 'v3',
      classification: 'populacao',
      status: 'operational',
      validatedAt: VALIDATED_AT,
      validationEvidence:
        'Agregados 6579/variável 9324 validado em 2026-12-12: Porto da Folha 27.345 hab. (2026).',
    },
  },
  {
    institution: {
      slug: 'pncp',
      name: 'Portal Nacional de Contratações Públicas',
      acronym: 'PNCP',
      sphere: 'federal',
      officialUrl: 'https://pncp.gov.br',
    },
    entry: {
      slug: 'pncp-consulta',
      name: 'PNCP — API de consulta (contratações e contratos)',
      description:
        'Contratações (codigoModalidadeContratacao + codigoMunicipioIbge) e contratos (cnpjOrgao) de todos os entes.',
      officialUrl: 'https://pncp.gov.br/api/consulta/v1',
      healthCheckUrl:
        'https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=20260101&dataFinal=20261231&codigoModalidadeContratacao=8&codigoMunicipioIbge=2805604&pagina=1&tamanhoPagina=10',
      authType: 'none',
      methods: ['GET'],
      format: 'json',
      rateLimit: 'tamanhoPagina de 10 a 50; 429 por ~40 s quando passa de ~1 chamada a cada 2 s',
      version: 'v1',
      classification: 'licitacoes-contratos',
      status: 'operational',
      validatedAt: VALIDATED_AT,
      validationEvidence:
        'Validado ao vivo em 2026-12-12 (Porto da Folha 2805604): contratações modalidade 6 → 200/2, dispensa 8 em 2026 → 200/16, vazio → 204; contratos cnpjOrgao=13131982000100 → 71 em 2026. Sem codigoModalidadeContratacao → 403; /contratos ignora uf/municipioIbge.',
    },
  },
  {
    institution: {
      slug: 'cgu',
      name: 'Controladoria-Geral da União',
      acronym: 'CGU',
      sphere: 'federal',
      officialUrl: 'https://www.gov.br/cgu',
    },
    entry: {
      slug: 'portal-transparencia-cgu',
      name: 'Portal da Transparência (CGU) — Executivo Federal',
      description:
        'Dados do Executivo Federal e cadastros CEIS/CNEP. NÃO cobre folha/contratos municipais.',
      officialUrl: 'https://portaldatransparencia.gov.br',
      authType: 'api_key',
      methods: ['GET'],
      format: 'json',
      classification: 'transparencia-federal-sancoes',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada; requer chave (chave-api-dados) para a API.',
    },
  },
  {
    institution: {
      slug: 'dados-gov-br',
      name: 'Portal Brasileiro de Dados Abertos',
      acronym: 'dados.gov.br',
      sphere: 'federal',
      officialUrl: 'https://dados.gov.br',
    },
    entry: {
      slug: 'dados-gov-br',
      name: 'dados.gov.br — catálogo de dados abertos',
      description: 'Catálogo nacional de conjuntos de dados abertos; fonte de descoberta de novas APIs.',
      officialUrl: 'https://dados.gov.br',
      authType: 'unknown',
      methods: ['GET'],
      format: 'json',
      classification: 'descoberta',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada.',
    },
  },
  {
    institution: { slug: 'tcu', name: 'Tribunal de Contas da União', acronym: 'TCU', sphere: 'federal', officialUrl: 'https://portal.tcu.gov.br' },
    entry: {
      slug: 'tcu-dados-abertos',
      name: 'TCU — dados abertos e fiscalização',
      description: 'Acórdãos, fiscalização e dados abertos do controle externo federal.',
      officialUrl: 'https://portal.tcu.gov.br',
      authType: 'unknown',
      methods: ['GET'],
      format: 'json',
      classification: 'controle-externo',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada.',
    },
  },
  {
    institution: { slug: 'tse', name: 'Tribunal Superior Eleitoral', acronym: 'TSE', sphere: 'federal', officialUrl: 'https://www.tse.jus.br' },
    entry: {
      slug: 'tse-dados-abertos',
      name: 'TSE — candidatos e eleitos (dados abertos)',
      description: 'Eleitos de 2024 por UF (CSV em ZIP, lido por faixa) e tabela oficial de códigos TSE–IBGE.',
      officialUrl: 'https://dadosabertos.tse.jus.br',
      healthCheckUrl: 'https://dadosabertos.tse.jus.br/api/3/action/package_show?id=candidatos-2024',
      authType: 'none',
      methods: ['GET'],
      format: 'csv',
      classification: 'eleitoral',
      status: 'operational',
      validatedAt: new Date('2026-12-22T00:00:00Z'),
      validationEvidence:
        'Validado ao vivo em 2026-12-22: consulta_cand_2024.zip aceita Range (206); Porto da Folha (TSE 32115 / IBGE 2805604) com 13 eleitos. A API do DivulgaCandContas responde 403 a clientes automáticos e não é usada.',
    },
  },
  {
    institution: { slug: 'banco-central', name: 'Banco Central do Brasil', acronym: 'BCB', sphere: 'federal', officialUrl: 'https://www.bcb.gov.br' },
    entry: {
      slug: 'bcb-dados-abertos',
      name: 'Banco Central — dados abertos (SGS/Olinda)',
      description: 'Séries econômicas, câmbio, Pix e instituições financeiras.',
      officialUrl: 'https://dadosabertos.bcb.gov.br',
      authType: 'none',
      methods: ['GET'],
      format: 'json',
      classification: 'economia',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada.',
    },
  },
  {
    institution: { slug: 'compras-gov-br', name: 'Compras.gov.br', sphere: 'federal', officialUrl: 'https://www.gov.br/compras' },
    entry: {
      slug: 'compras-gov-br',
      name: 'Compras.gov.br — compras públicas federais',
      description: 'Licitações, atas e contratos da administração federal; complementar ao PNCP.',
      officialUrl: 'https://www.gov.br/compras',
      authType: 'unknown',
      methods: ['GET'],
      format: 'json',
      classification: 'licitacoes-contratos',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada.',
    },
  },
  {
    institution: { slug: 'inep', name: 'Instituto Nacional de Estudos e Pesquisas Educacionais', acronym: 'INEP', sphere: 'federal', officialUrl: 'https://www.gov.br/inep' },
    entry: {
      slug: 'inep-dados-abertos',
      name: 'INEP — dados educacionais',
      description: 'Censo escolar, IDEB, ENEM e indicadores educacionais por município.',
      officialUrl: 'https://www.gov.br/inep/pt-br/acesso-a-informacao/dados-abertos',
      authType: 'none',
      methods: ['GET'],
      format: 'csv',
      classification: 'educacao',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada.',
    },
  },
  {
    institution: { slug: 'datasus', name: 'DATASUS — Ministério da Saúde', acronym: 'DATASUS', sphere: 'federal', officialUrl: 'https://datasus.saude.gov.br' },
    entry: {
      slug: 'datasus',
      name: 'DATASUS — dados de saúde',
      description: 'Produção ambulatorial/hospitalar, CNES e indicadores de saúde. Atenção a LGPD e regras de acesso.',
      officialUrl: 'https://datasus.saude.gov.br',
      authType: 'unknown',
      methods: ['GET'],
      format: 'csv',
      classification: 'saude',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada; avaliar LGPD antes de coletar.',
    },
  },
  {
    institution: { slug: 'ipea', name: 'Instituto de Pesquisa Econômica Aplicada', acronym: 'IPEA', sphere: 'federal', officialUrl: 'https://www.ipea.gov.br' },
    entry: {
      slug: 'ipeadata',
      name: 'IPEADATA — séries econômicas e sociais',
      description: 'Séries históricas econômicas, sociais e regionais.',
      officialUrl: 'http://www.ipeadata.gov.br',
      authType: 'none',
      methods: ['GET'],
      format: 'json',
      classification: 'economia',
      status: 'candidate',
      validationEvidence: 'Não validado nesta rodada.',
    },
  },
];

export async function seedApiCatalog(): Promise<void> {
  for (const { institution, entry } of CATALOG_SEED) {
    const inst = await prisma.institution.upsert({
      where: { slug: institution.slug },
      update: { name: institution.name, acronym: institution.acronym, sphere: institution.sphere, officialUrl: institution.officialUrl },
      create: institution,
    });
    await prisma.apiCatalogEntry.upsert({
      where: { slug: entry.slug },
      // Não rebaixar status já confirmado por health check em runtime.
      update: {
        name: entry.name,
        description: entry.description,
        officialUrl: entry.officialUrl,
        documentationUrl: entry.documentationUrl,
        healthCheckUrl: entry.healthCheckUrl,
        authType: entry.authType,
        methods: entry.methods,
        format: entry.format,
        rateLimit: entry.rateLimit,
        updateFrequency: entry.updateFrequency,
        version: entry.version,
        license: entry.license,
        classification: entry.classification,
      },
      create: { ...entry, institutionId: inst.id },
    });
  }
  console.log(`✅ Catálogo de APIs semeado: ${CATALOG_SEED.length} entradas`);
}

/**
 * Seed automático e idempotente no boot — o catálogo NÃO depende mais de
 * RUN_SEED manual (era por isso que PNCP/SICONFI/IBGE não apareciam:
 * seed desligado por padrão = catálogo vazio). Também garante health
 * check agendado (60 min) para cada fonte operacional.
 */
export async function ensureCatalogSeeded(): Promise<{ entries: number; schedules: number }> {
  await seedApiCatalog();
  const operational = await prisma.apiCatalogEntry.findMany({
    where: { status: 'operational', healthCheckUrl: { not: null } },
    select: { id: true },
  });
  let schedules = 0;
  for (const entry of operational) {
    const existing = await prisma.collectionSchedule.findFirst({
      where: { kind: 'health_check', apiCatalogEntryId: entry.id },
      select: { id: true },
    });
    if (!existing) {
      await prisma.collectionSchedule.create({
        data: {
          kind: 'health_check', apiCatalogEntryId: entry.id,
          intervalMinutes: 60, enabled: true, nextRunAt: new Date(),
        },
      });
      schedules++;
    }
  }
  return { entries: CATALOG_SEED.length, schedules };
}
