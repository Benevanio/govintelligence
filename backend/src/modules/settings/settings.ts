/**
 * Configurações públicas do site / financiamento comunitário (Seção 19).
 * Sem dado bancário armazenado: só a chave Pix pública configurada pelo
 * admin e o payload copia-e-cola derivado dela. Arrecadado só existe se
 * o admin registrar valor real — nunca simulado.
 */
export interface PublicSettings {
  showSupport: boolean;
  pixKey: string | null;
  pixPayload: string | null;
  pixQrImageUrl: string | null;
  supportUrl: string | null;
  monthlyGoal: number | null;
  raisedAmount: number | null;
  description: string | null;
  infrastructure: string | null;
  costsDescription: string | null;
  repositoryUrl: string | null;
  configured: boolean;
}

function field(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

/** CRC16-CCITT (0xFFFF) do padrão BR Code / EMV Pix. */
export function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Payload Pix copia-e-cola estático (BR Code) a partir da chave pública.
 * Nome/cidade genéricos do projeto; valor aberto (quem contribui escolhe).
 */
export function buildPixPayload(pixKey: string, name = 'GOVINTELLIGENCE', city = 'BRASIL'): string {
  const key = pixKey.trim();
  if (!key) throw new Error('Chave Pix vazia');
  const merchantAccount = field('00', 'br.gov.bcb.pix') + field('01', key);
  const additional = field('05', '***');
  const body =
    field('00', '01') +
    field('26', merchantAccount) +
    field('52', '0000') +
    field('53', '986') +
    field('58', 'BR') +
    field('59', name.slice(0, 25)) +
    field('60', city.slice(0, 15)) +
    field('62', additional) +
    '6304';
  return body + crc16(body);
}

/** Projeção pública: só campos públicos, payload derivado se não houver um salvo. */
export function toPublicSettings(row: Record<string, unknown> | null): PublicSettings {
  if (!row) {
    return {
      showSupport: true, pixKey: null, pixPayload: null, pixQrImageUrl: null,
      supportUrl: null, monthlyGoal: null, raisedAmount: null, description: null,
      infrastructure: null, costsDescription: null, repositoryUrl: null, configured: false,
    };
  }
  const pixKey = (row.pixKey as string | null) ?? null;
  const savedPayload = (row.pixPayload as string | null) ?? null;
  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    showSupport: row.showSupport !== false,
    pixKey,
    pixPayload: savedPayload ?? (pixKey ? buildPixPayload(pixKey) : null),
    pixQrImageUrl: (row.pixQrImageUrl as string | null) ?? null,
    supportUrl: (row.supportUrl as string | null) ?? null,
    monthlyGoal: num(row.monthlyGoal),
    raisedAmount: num(row.raisedAmount),
    description: (row.description as string | null) ?? null,
    infrastructure: (row.infrastructure as string | null) ?? null,
    costsDescription: (row.costsDescription as string | null) ?? null,
    repositoryUrl: (row.repositoryUrl as string | null) ?? null,
    configured: Boolean(pixKey || savedPayload || row.supportUrl),
  };
}
