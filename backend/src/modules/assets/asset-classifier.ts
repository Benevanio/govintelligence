/**
 * Classifica textos oficiais de compra sobre veículos, máquinas e
 * equipamentos. Regras fixas e auditáveis: o termo que levou à classificação
 * é guardado no registro (`matchedTerm`).
 */

export type AssetNature = 'acquisition' | 'maintenance' | 'rental' | 'fuel' | 'disposal' | 'other';

export interface AssetClassification {
  assetType: string;
  nature: AssetNature;
  matchedTerm: string;
}

/** Ordem importa: do termo mais específico para o mais genérico. */
const ASSET_TERMS: Array<[type: string, pattern: RegExp]> = [
  ['ambulancia', /\b(ambulancias?|samu)\b/],
  ['retroescavadeira', /\bretro\s?-?escavadeiras?\b/],
  ['motoniveladora', /\b(motoniveladoras?|patrol)\b/],
  ['escavadeira', /\b(mini\s?-?)?escavadeiras?\b/],
  ['pa_carregadeira', /\b(pas?\s+carregadeiras?|pa-carregadeiras?|minicarregadeiras?)\b/],
  ['trator', /\b(micro\s?-?)?tratore?s?\b/],
  ['maquina_agricola', /\b(rocadeiras?|arados?|grades? aradoras?|plantadeiras?|colheitadeiras?|ensiladeiras?|semeadeiras?|implementos? agricolas?|maquinas? agricolas?|equipamentos? agricolas?|perfuratriz(es)?)\b/],
  ['caminhao', /\b(caminh(ao|oes)|cacambas?|carro[- ]pipa|carros[- ]pipa|compactador de lixo)\b/],
  ['onibus', /\b((micro\s?-?)?onibus)\b/],
  ['van', /\b(vans?|furg(ao|oes))\b/],
  ['motocicleta', /\b(motocicletas?|motonetas?)\b/],
  ['embarcacao', /\b(embarcac(ao|oes)|lanchas?|barcos?)\b/],
  ['automovel', /\b(automove(l|is)|caminhonetes?|camionetes?|pick\s?-?ups?|veiculos? (de passeio|leves?|utilitarios?))\b/],
  ['equipamento_hospitalar', /\b(equipamentos? (medicos?|hospitalar(es)?|odontologicos?)|equipamentos? medico[- ]hospitalar(es)?|raios?[- ]?x|ultrassom|desfibrilador(es)?|autoclaves?)\b/],
  ['maquina_pesada', /\b(maquinas? pesadas?|rolos? compactador(es)?|maquinarios?|maquinas)\b/],
  ['veiculo', /\b(veiculos?|frota|automotor(es|as)?|automotivos?|automotivas?)\b/],
];

/** "Lanche", "máquina de costura" etc. não são frota nem maquinário. */
const NOT_AN_ASSET = /\bmaquinas? de (costura|lavar|cartao|xerox|cortar cabelo|solda|cafe)\b/g;

/** Aluguel de garagem ou galpão cita a frota, mas o bem é o imóvel. */
const REAL_ESTATE = /\b(locac(ao|oes)|aluguel|aquisic(ao|oes)|desapropriac(ao|oes)) (de |do |dos |um |01 |\(um\) )*(imove(l|is)|predios?|galp(ao|oes)|terrenos?|salas?)\b/;
const RENTAL = /\b(locac(ao|oes)|locar|locad[oa]s?|aluguel|alugueis)\b/;
const DISPOSAL = /\b(alienac(ao|oes)|inserviveis|leil(ao|oes))\b/;
const FUEL = /\b(combustive(l|is)|gasolina|diesel|etanol|abastecimento de (veiculos|frota))\b/;
const MAINTENANCE = /\b(manutenc(ao|oes)|pecas?|pneus?|pneumaticos?|consertos?|reparos?|lubrificantes?|baterias?|mecanic[oa]s?|retifica|borracharia|lavagens?|recapagens?|filtros?)\b/;
const ACQUISITION = /\b(aquisic(ao|oes)|compras?|adquirir|fornecimento)\b/;

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function firstIndex(pattern: RegExp, text: string): number {
  const index = text.search(pattern);
  return index < 0 ? Number.POSITIVE_INFINITY : index;
}

export function classifyAsset(text: string | null | undefined, modality?: string | null): AssetClassification | null {
  if (!text) return null;
  const plain = normalizeText(text).replace(NOT_AN_ASSET, ' ');
  const isAuction = /leil/.test(normalizeText(modality ?? ''));

  let asset: { type: string; term: string } | null = null;
  for (const [type, pattern] of ASSET_TERMS) {
    const match = pattern.exec(plain);
    if (match) {
      asset = { type, term: match[0] };
      break;
    }
  }
  const fuel = FUEL.exec(plain);
  if (!asset) return fuel ? { assetType: 'combustivel', nature: 'fuel', matchedTerm: fuel[0] } : null;
  const result = (nature: AssetNature) => ({ assetType: asset.type, nature, matchedTerm: asset.term });

  if (REAL_ESTATE.test(plain)) return null;

  // Locação costuma citar manutenção e combustível "por conta da contratada".
  // Já em "fornecimento de combustível para veículos locados", o objeto é o combustível.
  const fuelAt = firstIndex(FUEL, plain);
  const rentalAt = firstIndex(RENTAL, plain);
  if (rentalAt < fuelAt) return result('rental');
  if (isAuction || DISPOSAL.test(plain)) return result('disposal');
  if (fuel) return { assetType: 'combustivel', nature: 'fuel', matchedTerm: fuel[0] };

  // "Aquisição de peças para veículos" é manutenção: a peça vem antes do
  // veículo. "Aquisição de ônibus com pneus reserva" continua compra.
  const assetAt = plain.indexOf(asset.term);
  const maintenanceAt = firstIndex(MAINTENANCE, plain);
  const acquisitionAt = firstIndex(ACQUISITION, plain);
  if (maintenanceAt < assetAt || (maintenanceAt < Infinity && acquisitionAt === Infinity)) {
    return result('maintenance');
  }
  if (acquisitionAt < Infinity && assetAt - acquisitionAt < 160 && assetAt > acquisitionAt) {
    return result('acquisition');
  }
  return result('other');
}
