const oneDecimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const whole = new Intl.NumberFormat('pt-BR');

export const money = (v: number | null | undefined) => (v == null ? 'não informado' : full.format(v));
/** Por extenso: "mi" e "bi" não são óbvios para todo mundo. */
export function moneyShort(v: number | null | undefined): string {
  if (v == null || Math.abs(v) < 10_000) return money(v);
  const [size, one, many] = v >= 999_950_000 ? [1e9, 'bilhão', 'bilhões'] : v >= 999_950 ? [1e6, 'milhão', 'milhões'] : [1e3, 'mil', 'mil'];
  const amount = Math.round((v / (size as number)) * 10) / 10;
  return `R$ ${oneDecimal.format(amount)} ${amount < 2 ? one : many}`;
}
export const number = (v: number) => whole.format(v);

/** "2026 (até outubro)" quando o ano ainda não fechou. */
export const MONTH = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const period = (y: { year: number; untilMonth: number }) =>
  y.untilMonth >= 12 ? String(y.year) : `${y.year}, até ${MONTH[y.untilMonth - 1]}`;

export const day = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : 'data não informada';
export const dayLocal = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('pt-BR') : '');

export const plain = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** "De cada R$ 100": arredonda sem fingir zero. */
export const perHundred = (percent: number) => (percent < 1 ? 'menos de R$ 1' : `R$ ${Math.round(percent)}`);

/** Textos oficiais vêm em caixa alta; em minúsculas ficam legíveis. */
export function readable(text: string | null | undefined): string {
  if (!text) return '';
  const letters = text.replace(/[^A-Za-zÀ-ÿ]/g, '');
  const upper = letters.replace(/[^A-ZÀ-Þ]/g, '').length;
  if (letters.length < 8 || upper / letters.length < 0.7) return text;
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

const SMALL = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o', 'em', 'para']);
const ACRONYM = /^(ltda|me|epp|eireli|s\/?a|sa|mei|ss|cnpj|[a-z]{2})\.?$/;

/** Nome de pessoa, empresa ou órgão em caixa alta vira "Maria da Silva Ltda". */
export function properName(text: string | null | undefined): string {
  if (!text) return '';
  if (/[a-zà-ÿ]/.test(text)) return text;
  return text.toLowerCase().split(/\s+/).filter(Boolean).map((word, i) => {
    if (i > 0 && SMALL.has(word)) return word;
    if (word === 'ltda') return 'Ltda';
    if (ACRONYM.test(word)) return word.toUpperCase();
    return word.replace(/(^|[-/(.'"])([a-zà-ÿ])/g, (_, sep: string, letter: string) => sep + letter.toUpperCase());
  }).join(' ');
}

export const STATES: Array<[string, string]> = [
  ['AC', 'Acre'], ['AL', 'Alagoas'], ['AP', 'Amapá'], ['AM', 'Amazonas'], ['BA', 'Bahia'], ['CE', 'Ceará'],
  ['DF', 'Distrito Federal'], ['ES', 'Espírito Santo'], ['GO', 'Goiás'], ['MA', 'Maranhão'], ['MT', 'Mato Grosso'],
  ['MS', 'Mato Grosso do Sul'], ['MG', 'Minas Gerais'], ['PA', 'Pará'], ['PB', 'Paraíba'], ['PR', 'Paraná'],
  ['PE', 'Pernambuco'], ['PI', 'Piauí'], ['RJ', 'Rio de Janeiro'], ['RN', 'Rio Grande do Norte'],
  ['RS', 'Rio Grande do Sul'], ['RO', 'Rondônia'], ['RR', 'Roraima'], ['SC', 'Santa Catarina'],
  ['SP', 'São Paulo'], ['SE', 'Sergipe'], ['TO', 'Tocantins'],
];
