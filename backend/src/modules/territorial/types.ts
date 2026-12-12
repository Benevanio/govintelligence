/**
 * Seção 20 — Fase Final territorial: constantes e textos honestos.
 *
 * Regra absoluta (20.11): zero mock, zero falsa cobertura. Cadastro
 * territorial ≠ cobertura de dados; fonte identificada ≠ integrada ≠
 * monitorada. Os textos abaixo são os que a API/UI exibem quando falta
 * evidência — nunca preencher lacuna com presunção.
 */

export const COVERAGE_STATUSES = [
  'not_mapped',
  'mapped',
  'source_identified',
  'integration_in_development',
  'integrated',
  'monitoring_operational',
  'source_unavailable',
  'source_nonexistent',
  'awaiting_validation',
] as const;
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number];

export const COVERAGE_LABELS: Record<CoverageStatus, string> = {
  not_mapped: 'Não mapeado',
  mapped: 'Mapeado',
  source_identified: 'Fonte identificada',
  integration_in_development: 'Integração em desenvolvimento',
  integrated: 'Integrado',
  monitoring_operational: 'Monitoramento operacional',
  source_unavailable: 'Fonte indisponível',
  source_nonexistent: 'Fonte inexistente',
  awaiting_validation: 'Aguardando validação',
};

export const SOURCE_STATUSES = [
  'pending_validation',
  'identified',
  'integration_pending',
  'integrated',
  'monitoring_operational',
  'unavailable',
  'nonexistent',
  'unverified',
] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

/** Textos honestos obrigatórios da Seção 20.11. */
export const HONEST_TEXT = {
  sourceNotIdentified: 'Fonte não identificada.',
  notPublished: 'Informação não disponibilizada pela fonte consultada.',
  sourceUnavailable: 'Fonte identificada, mas atualmente indisponível.',
  integrationPending: 'Fonte identificada, integração pendente.',
  unverified: 'Status não verificado.',
  districtNotMapped: 'Comarca não mapeada — nenhuma fonte oficial importada para este município.',
  coordinatesUnavailable:
    'Coordenadas não disponibilizadas pela API de Localidades do IBGE; só entram com fonte real (malha municipal/cadastro).',
} as const;

export const INSTITUTION_BRANCHES = [
  'executive',
  'legislative',
  'control',
  'judiciary',
  'other',
] as const;

/**
 * Checklist de instituições procuradas por município (20.2). É uma lista de
 * verificação, NÃO um cadastro presumido: item sem registro evidenciado é
 * exibido como "Fonte não identificada".
 */
export const INSTITUTION_CHECKLIST: { branch: string; kind: string; label: string }[] = [
  { branch: 'executive', kind: 'prefeitura', label: 'Prefeitura' },
  { branch: 'executive', kind: 'gabinete', label: 'Gabinete do prefeito' },
  { branch: 'executive', kind: 'secretaria', label: 'Secretarias municipais' },
  { branch: 'executive', kind: 'procuradoria', label: 'Procuradoria municipal' },
  { branch: 'executive', kind: 'controladoria', label: 'Controladoria municipal' },
  { branch: 'executive', kind: 'ouvidoria', label: 'Ouvidoria' },
  { branch: 'legislative', kind: 'camara', label: 'Câmara municipal' },
  { branch: 'control', kind: 'tribunal_contas', label: 'Tribunal de Contas competente' },
  { branch: 'control', kind: 'ministerio_publico', label: 'Ministério Público competente' },
  { branch: 'judiciary', kind: 'tribunal_justica', label: 'Tribunal de Justiça estadual' },
  { branch: 'other', kind: 'universidade', label: 'Universidade / instituto federal' },
  { branch: 'other', kind: 'hospital', label: 'Hospital público' },
  { branch: 'other', kind: 'autarquia', label: 'Autarquia' },
  { branch: 'other', kind: 'empresa_publica', label: 'Empresa pública' },
  { branch: 'other', kind: 'consorcio', label: 'Consórcio intermunicipal' },
];

/** Fontes procuradas por município no Discovery Engine (20.4). */
export const SOURCE_KINDS = [
  'prefeitura_site',
  'camara_site',
  'transparencia',
  'diario_oficial',
  'licitacoes',
  'contratos',
  'servidores',
  'despesas',
  'receitas',
  'obras',
  'legislacao',
  'api',
  'dados_abertos',
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_KIND_LABELS: Record<string, string> = {
  prefeitura_site: 'Site oficial da prefeitura',
  camara_site: 'Site oficial da Câmara',
  transparencia: 'Portal da transparência',
  diario_oficial: 'Diário oficial',
  licitacoes: 'Licitações',
  contratos: 'Contratos',
  servidores: 'Servidores',
  despesas: 'Despesas',
  receitas: 'Receitas',
  obras: 'Obras públicas',
  legislacao: 'Legislação municipal',
  api: 'API pública',
  dados_abertos: 'Dados abertos',
  outro: 'Outra fonte',
};
