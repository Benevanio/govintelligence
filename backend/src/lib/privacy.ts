/**
 * Minimização de dados pessoais na saída da API (LGPD).
 *
 * CNPJ é público; CPF de pessoa física contratada só sai mascarado, no mesmo
 * formato do Portal da Transparência (***.456.789-**). O registro bruto da
 * fonte (`rawData`) fica restrito a quem opera a plataforma.
 */

const FORMATTED_CPF = /\b\d{3}\.(\d{3})\.(\d{3})-\d{2}\b/g;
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
    return text.replace(FORMATTED_CPF, '***.$1.$2-**') as T;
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
