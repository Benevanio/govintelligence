import { prisma } from '../../database/prisma';

/**
 * Biblioteca inicial de consultas OSINT configuráveis. São apenas
 * templates — nenhuma busca é executada no seed e nenhum resultado é
 * inventado. Execução exige provedor legítimo (API oficial com chave ou
 * importação manual/CSV).
 */
export const OSINT_SEED_QUERIES = [
  {
    name: 'Diário oficial do município',
    template: 'site:{{dominio}} "diário oficial" {{municipio}} filetype:pdf after:{{ano}}-01-01',
    category: 'diario_oficial',
    institution: 'Prefeitura municipal',
  },
  {
    name: 'Editais de licitação publicados',
    template: 'site:{{dominio}} edital licitação {{municipio}} filetype:pdf',
    category: 'edital',
    institution: 'Prefeitura municipal',
  },
  {
    name: 'Contratos e extratos publicados',
    template: 'site:{{dominio}} "extrato de contrato" {{municipio}}',
    category: 'contrato',
    institution: 'Prefeitura municipal',
  },
  {
    name: 'Relatórios de gestão fiscal',
    template: 'site:{{dominio}} "relatório de gestão fiscal" {{municipio}} filetype:pdf',
    category: 'relatorio',
    institution: 'Prefeitura municipal',
  },
  {
    name: 'Atas de registro de preços',
    template: 'site:{{dominio}} "ata de registro de preços" {{municipio}}',
    category: 'contrato',
    institution: 'Prefeitura municipal',
  },
  {
    name: 'PNCP — contratações do município',
    template: 'site:pncp.gov.br {{municipio}} {{uf}} contratação',
    category: 'edital',
    institution: 'PNCP',
  },
] as const;

export async function seedOsintQueries(): Promise<void> {
  for (const query of OSINT_SEED_QUERIES) {
    await prisma.osintQuery.upsert({
      where: { name: query.name },
      update: {},
      create: { ...query },
    });
  }
}
