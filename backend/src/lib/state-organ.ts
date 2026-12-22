const STATE_NAMES: Record<string, string> = {
  AC: 'acre', AL: 'alagoas', AP: 'amapa', AM: 'amazonas', BA: 'bahia', CE: 'ceara', DF: 'distrito federal',
  ES: 'espirito santo', GO: 'goias', MA: 'maranhao', MT: 'mato grosso', MS: 'mato grosso do sul', MG: 'minas gerais',
  PA: 'para', PB: 'paraiba', PR: 'parana', PE: 'pernambuco', PI: 'piaui', RJ: 'rio de janeiro', RN: 'rio grande do norte',
  RS: 'rio grande do sul', RO: 'rondonia', RR: 'roraima', SC: 'santa catarina', SP: 'sao paulo', SE: 'sergipe', TO: 'tocantins',
};

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Estatais como DESO e Banese se declaram municipais ("M") no PNCP. O nome
 * denuncia: empresa que leva o nome do estado e não cita o município.
 */
export function isStateCompany(organName: string | undefined, municipality: { city: string; state: string }): boolean {
  const name = plain(organName ?? '');
  const state = STATE_NAMES[municipality.state];
  if (!state || !new RegExp(`\\b(d[eoa]|estado) ${state}\\b`).test(name)) return false;
  if (/\bmunicip|\bprefeitura\b|\bcamara\b|\bfundo\b/.test(name) || name.includes(plain(municipality.city))) return false;
  return /\b(companhia|cia|banco|empresa|centrais|loteria)\b|\bs\.? ?\/?a\.?$|\bestad(o|ual)\b/.test(name);
}
