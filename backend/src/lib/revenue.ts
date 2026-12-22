const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const PUBLIC_PLACE = '(area|espaco|imovel|imoveis|quiosque|box|boxes|bem|bens|predio|terreno|loja|cantina|lanchonete|ativo)';

/** Mesmas expressões da migração 20261224_dinheiro_que_entra. */
const INCOMING = [
  /captacao de recursos.{0,80}patrocinio/,
  /(credenciamento|chamamento|selecao|interessad[ao]s).{0,200}(aquisicao de|adquirir) cotas de patrocinio/,
  /explorar.{0,60}gestao da folha/,
  new RegExp(`^(permissao|concessao|autorizacao|cessao)( de uso)? (onerosa|remunerada).{0,60}\\b${PUBLIC_PLACE}s?\\b`),
  new RegExp(`\\buso oneroso\\b.{0,80}\\b${PUBLIC_PLACE}s? public`),
  /^(constitui objeto da presente licitacao )?(a )?alienacao\b(?!.{0,20}fiduciaria).{0,60}\b(bem|bens|imovel|imoveis|veiculos?|terrenos?|lotes?)\b/,
];

/**
 * O PNCP às vezes registra como despesa o que o município recebe. Só vale
 * redação inequívoca: "contratação de patrocínio" ou de leiloeiro é gasto.
 */
export function describesIncomingMoney(object: string | null | undefined, modality?: string | null): boolean {
  if (/^leilao\b/.test(plain(modality ?? ''))) return true;
  const text = plain(object ?? '').replace(/^(\[[^\]]*\][ -]*)+/, '');
  return INCOMING.some((pattern) => pattern.test(text));
}

export type RevenueBasis = 'source' | 'text' | 'contract';

export function revenueFields(
  record: { object?: string | null; modality?: string | null; isRevenue?: boolean }
): { isRevenue: boolean; revenueBasis: RevenueBasis | null } {
  if (record.isRevenue) return { isRevenue: true, revenueBasis: 'source' };
  return describesIncomingMoney(record.object, record.modality)
    ? { isRevenue: true, revenueBasis: 'text' }
    : { isRevenue: false, revenueBasis: null };
}
