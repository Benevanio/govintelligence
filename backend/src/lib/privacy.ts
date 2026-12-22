/**
 * Minimização de dados pessoais na saída da API (LGPD).
 *
 * CNPJ é público; CPF de pessoa física contratada só sai mascarado, no mesmo
 * formato do Portal da Transparência (***.456.789-**). O registro bruto da
 * fonte (`rawData`) fica restrito a quem opera a plataforma.
 */

const FORMATTED_CPF = /\b\d{3}\.(\d{3})\.(\d{3})-\d{2}\b/g;
/** Identificadores podem ter 11 dígitos por acaso e quebrariam se alterados. */
const IDENTIFIER_KEYS = /^(id|externalId|processNumber|contractNumber|.*(Id|Url|Hash))$|^url$/;
const DOCUMENT_KEYS = new Set(['document', 'supplierDocument', 'documentMasked', 'snippet']);

export function maskCpf(value: string): string {
  const digits = value.replace(/\D/g, '');
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

/** CPF tem 11 dígitos; CNPJ (14) e documento já mascarado passam intactos. */
export function publicDocument(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(value.trim()) ? maskCpf(value) : value;
}

function isValidCpf(digits: string): boolean {
  if (/^(\d)\1{10}$/.test(digits)) return false;
  return [9, 10].every((length) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i);
    return ((sum * 10) % 11) % 10 === Number(digits[length]);
  });
}

/** Razão social de MEI traz o CPF no fim: "FULANO DE TAL 12345678909". */
export function maskEmbeddedCpf(text: string): string {
  return text
    .replace(FORMATTED_CPF, '***.$1.$2-**')
    .replace(/(?<!\d)\d{11}(?!\d)/g, (digits) => (isValidCpf(digits) ? maskCpf(digits) : digits));
}

/** Buscar por CPF permitiria confirmar o número completo de alguém. */
export function looksLikeCpf(query: string): boolean {
  return /^\d{3}\.?\d{3}\.?\d{3}-?\d{2}$/.test(query.replace(/["\s]/g, ''));
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function redactForPublic<T>(value: T, key = ''): T {
  if (typeof value === 'string') {
    const text = DOCUMENT_KEYS.has(key) ? (publicDocument(value) as string) : value;
    return (IDENTIFIER_KEYS.test(key) ? text.replace(FORMATTED_CPF, '***.$1.$2-**') : maskEmbeddedCpf(text)) as T;
  }
  if (Array.isArray(value)) return value.map((item) => redactForPublic(item, key)) as T;
  if (value && typeof value === 'object' && isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value)) {
      if (childKey === 'rawData') continue;
      out[childKey] = redactForPublic(child, childKey);
    }
    return out as T;
  }
  return value;
}
