/** Termos do orçamento público em linguagem comum. */

export interface AreaInfo {
  name: string;
  label: string;
  description: string;
}

/** Funções de governo da Portaria MOG 42/1999. */
export const AREAS: Record<string, AreaInfo> = {
  '01': { name: 'Legislativa', label: 'Câmara Municipal', description: 'Funcionamento da Câmara e trabalho dos vereadores.' },
  '02': { name: 'Judiciária', label: 'Ações na Justiça', description: 'Defesa do município e pagamentos ligados a processos judiciais.' },
  '03': { name: 'Essencial à Justiça', label: 'Apoio à Justiça', description: 'Procuradoria e assistência jurídica.' },
  '04': { name: 'Administração', label: 'Administração da prefeitura', description: 'Funcionamento da prefeitura: gestão, finanças, controle e planejamento.' },
  '05': { name: 'Defesa Nacional', label: 'Defesa nacional', description: 'Apoio a serviços militares.' },
  '06': { name: 'Segurança Pública', label: 'Segurança', description: 'Guarda municipal, defesa civil e prevenção.' },
  '07': { name: 'Relações Exteriores', label: 'Relações exteriores', description: 'Cooperação internacional.' },
  '08': { name: 'Assistência Social', label: 'Assistência social', description: 'Apoio a famílias, crianças, idosos e pessoas com deficiência.' },
  '09': { name: 'Previdência Social', label: 'Aposentadorias e pensões', description: 'Benefícios dos servidores aposentados e pensionistas.' },
  '10': { name: 'Saúde', label: 'Saúde', description: 'Postos de saúde, hospitais, remédios e vigilância sanitária.' },
  '11': { name: 'Trabalho', label: 'Trabalho e emprego', description: 'Qualificação profissional e apoio ao emprego.' },
  '12': { name: 'Educação', label: 'Educação', description: 'Creches, escolas, merenda, transporte escolar e professores.' },
  '13': { name: 'Cultura', label: 'Cultura e festas', description: 'Eventos, festas, patrimônio histórico e apoio à cultura.' },
  '14': { name: 'Direitos da Cidadania', label: 'Direitos da cidadania', description: 'Defesa de direitos individuais e coletivos.' },
  '15': { name: 'Urbanismo', label: 'Ruas e serviços urbanos', description: 'Pavimentação, praças, iluminação e limpeza urbana.' },
  '16': { name: 'Habitação', label: 'Moradia', description: 'Construção e melhoria de casas populares.' },
  '17': { name: 'Saneamento', label: 'Água e esgoto', description: 'Abastecimento de água, esgoto e drenagem.' },
  '18': { name: 'Gestão Ambiental', label: 'Meio ambiente', description: 'Preservação, controle ambiental e recursos hídricos.' },
  '19': { name: 'Ciência e Tecnologia', label: 'Ciência e tecnologia', description: 'Pesquisa, inovação e difusão de conhecimento.' },
  '20': { name: 'Agricultura', label: 'Agricultura', description: 'Apoio a produtores rurais, abastecimento e irrigação.' },
  '21': { name: 'Organização Agrária', label: 'Organização agrária', description: 'Regularização e assentamento no campo.' },
  '22': { name: 'Indústria', label: 'Indústria', description: 'Apoio à atividade industrial.' },
  '23': { name: 'Comércio e Serviços', label: 'Comércio e turismo', description: 'Promoção do comércio, dos serviços e do turismo.' },
  '24': { name: 'Comunicações', label: 'Comunicação', description: 'Telecomunicações e serviços postais.' },
  '25': { name: 'Energia', label: 'Energia', description: 'Energia elétrica e conservação de energia.' },
  '26': { name: 'Transporte', label: 'Estradas e transporte', description: 'Estradas vicinais, pontes e transporte público.' },
  '27': { name: 'Desporto e Lazer', label: 'Esporte e lazer', description: 'Quadras, competições e atividades de lazer.' },
  '28': { name: 'Encargos Especiais', label: 'Dívidas e encargos', description: 'Pagamento de dívidas, precatórios e outras obrigações.' },
};

export const normalizeName = (text: string) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const CODE_BY_NAME = new Map(Object.entries(AREAS).map(([code, area]) => [normalizeName(area.name), code]));

/** RREO publica só o nome da função; DCA publica "10 - Saúde". */
export function areaCode(account: string): string | null {
  const coded = /^(\d{2}) - /.exec(account);
  if (coded) return AREAS[coded[1]] ? coded[1] : null;
  return CODE_BY_NAME.get(normalizeName(account)) ?? null;
}

export interface NatureGroup {
  key: string;
  label: string;
  description: string;
  codes: string[];
  minus?: string[];
}

/**
 * Grupos que não se sobrepõem, da DCA Anexo I-D. `minus` tira a parcela
 * intraorçamentária (modalidade 91) e o que já aparece em outro grupo.
 */
export const NATURE_GROUPS: NatureGroup[] = [
  { key: 'pessoal', label: 'Salários e encargos', description: 'Servidores, temporários, aposentados pagos pelo município e contribuições.', codes: ['3.1.00'], minus: ['3.1.91'] },
  { key: 'servicos_empresas', label: 'Serviços de empresas', description: 'Empresas contratadas: limpeza, transporte, shows, manutenção, sistemas.', codes: ['3.3.90.39'] },
  { key: 'material_consumo', label: 'Materiais de uso diário', description: 'Merenda, remédios, combustível, material de limpeza e de escritório.', codes: ['3.3.90.30'] },
  { key: 'servicos_pessoas', label: 'Serviços de pessoas', description: 'Pessoas físicas contratadas sem vínculo de servidor.', codes: ['3.3.90.36'] },
  { key: 'diarias', label: 'Diárias de viagem', description: 'Valores pagos a servidores em viagem a trabalho.', codes: ['3.3.90.14'] },
  { key: 'consultoria', label: 'Consultorias', description: 'Assessoria e consultoria técnica.', codes: ['3.3.90.35'] },
  { key: 'entidades', label: 'Repasses a entidades', description: 'Transferências a instituições sem fins lucrativos.', codes: ['3.3.50'] },
  { key: 'outras_correntes', label: 'Outras despesas do dia a dia', description: 'Demais despesas de funcionamento.', codes: ['3.3.00'], minus: ['3.3.91', '3.3.90.39', '3.3.90.30', '3.3.90.36', '3.3.90.14', '3.3.90.35', '3.3.50'] },
  { key: 'obras', label: 'Obras', description: 'Construções, reformas e instalações.', codes: ['4.4.90.51'] },
  { key: 'equipamentos', label: 'Veículos, máquinas e equipamentos', description: 'Compra de bens duráveis: veículos, tratores, computadores, móveis e equipamentos de saúde.', codes: ['4.4.90.52'] },
  { key: 'outros_investimentos', label: 'Outros investimentos', description: 'Demais investimentos, como terrenos e participação em empresas.', codes: ['4.4.00', '4.5.00'], minus: ['4.4.91', '4.5.91', '4.4.90.51', '4.4.90.52'] },
  { key: 'divida', label: 'Pagamento de dívidas', description: 'Juros e parcelas de empréstimos.', codes: ['3.2.00', '4.6.00'], minus: ['3.2.91', '4.6.91'] },
];
