import Papa from 'papaparse';
import { prisma } from '../../database/prisma';
import { tdb } from './db';
import { recomputeCoverage } from './coverage';

/**
 * Módulo judiciário / comarcas (20.3).
 *
 * Não há, hoje, uma base nacional estruturada e oficial de comarcas ×
 * municípios acessível por API (verificação em docs/TERRITORIAL.md): a
 * organização judiciária é estadual, publicada por cada TJ/Corregedoria, e
 * o CNJ não expõe essa relação como dado estruturado público. Portanto:
 * módulo completo + importador CSV/JSON de fonte oficial (tribunal/CNJ) +
 * estado honesto "não mapeada" onde não houver importação. Comarca nunca
 * é inventada nem inferida do nome do município.
 */

export interface ComarcaRow {
  courtName: string;
  courtAcronym?: string;
  uf: string;
  districtName: string;
  entrancia?: string;
  externalCode?: string;
  officialUrl?: string;
  /** Códigos IBGE dos municípios abrangidos (relação M:N). */
  municipalityIbgeCodes: string[];
  unitName?: string;
  unitKind?: string;
  unitAddress?: string;
}

const OFFICIAL_JUDICIARY = /\.(jus|mp|def|tc|gov|leg)\.br$/i;

/** Fonte oficial judiciária? Determina verified vs unverified. */
export function isOfficialJudiciarySource(sourceUrl: string): boolean {
  try {
    return OFFICIAL_JUDICIARY.test(new URL(sourceUrl).hostname);
  } catch {
    return false;
  }
}

function splitCodes(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((c) => String(c).trim()).filter(Boolean);
  if (typeof raw === 'string') {
    return raw.split(/[;,\s]+/).map((c) => c.trim()).filter((c) => /^\d{7}$/.test(c));
  }
  if (typeof raw === 'number') return [String(raw)];
  return [];
}

export function parseComarcaRows(input: unknown): ComarcaRow[] {
  const rows: Record<string, unknown>[] = [];
  if (typeof input === 'string') {
    const parsed = Papa.parse<Record<string, string>>(input, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
    });
    rows.push(...parsed.data);
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (item && typeof item === 'object') rows.push(item as Record<string, unknown>);
    }
  }
  const out: ComarcaRow[] = [];
  for (const r of rows) {
    const pick = (...keys: string[]) => {
      for (const k of keys) {
        const v = r[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
        if (typeof v === 'number') return String(v);
      }
      return undefined;
    };
    const courtName = pick('courtname', 'court_name', 'tribunal', 'court');
    const districtName = pick('districtname', 'district_name', 'comarca', 'district');
    const uf = pick('uf', 'estado')?.toUpperCase();
    const codes = splitCodes(
      r.municipalityibgecodes ?? r.municipality_ibge_codes ?? r.codigos_ibge ??
        r.codigo_ibge ?? r.ibge ?? r.municipios
    );
    if (!courtName || !districtName || !uf || codes.length === 0) continue;
    out.push({
      courtName,
      courtAcronym: pick('courtacronym', 'sigla_tribunal', 'acronym'),
      uf,
      districtName,
      entrancia: pick('entrancia', 'entrância'),
      externalCode: pick('externalcode', 'codigo_cnj', 'cnj_code'),
      officialUrl: pick('officialurl', 'url_oficial', 'url'),
      municipalityIbgeCodes: codes,
      unitName: pick('unitname', 'unidade', 'forum', 'fórum'),
      unitKind: pick('unitkind', 'tipo_unidade'),
      unitAddress: pick('unitaddress', 'endereco', 'endereço'),
    });
  }
  return out;
}

export interface ComarcaImportResult {
  rows: number;
  courts: number;
  districts: number;
  links: number;
  units: number;
  unknownIbgeCodes: string[];
  verificationStatus: string;
}

/**
 * Importa comarcas de fonte declarada. `sourceUrl` é obrigatória e fica
 * gravada em cada registro; verified só se o domínio for oficial
 * judiciário/governamental. Município desconhecido é reportado, não criado.
 */
export async function importComarcas(args: {
  rows: ComarcaRow[];
  sourceUrl: string;
}): Promise<ComarcaImportResult> {
  if (!args.sourceUrl) throw new Error('sourceUrl oficial é obrigatória para importar comarcas.');
  const verificationStatus = isOfficialJudiciarySource(args.sourceUrl) ? 'verified' : 'unverified';
  const result: ComarcaImportResult = {
    rows: args.rows.length,
    courts: 0,
    districts: 0,
    links: 0,
    units: 0,
    unknownIbgeCodes: [],
    verificationStatus,
  };
  const touchedMunicipalities = new Set<string>();

  for (const row of args.rows) {
    const court = await tdb.court.upsert({
      where: { name_uf: { name: row.courtName, uf: row.uf } },
      create: {
        name: row.courtName,
        acronym: row.courtAcronym ?? null,
        uf: row.uf,
        sphere: 'estadual',
        officialUrl: row.officialUrl ?? null,
        sourceUrl: args.sourceUrl,
        verificationStatus,
      },
      update: { acronym: row.courtAcronym ?? undefined, sourceUrl: args.sourceUrl, verificationStatus },
    });
    result.courts++;
    const district = await tdb.judicialDistrict.upsert({
      where: { courtId_name_uf: { courtId: court.id, name: row.districtName, uf: row.uf } },
      create: {
        courtId: court.id,
        name: row.districtName,
        uf: row.uf,
        entrancia: row.entrancia ?? null,
        externalCode: row.externalCode ?? null,
        officialUrl: row.officialUrl ?? null,
        sourceUrl: args.sourceUrl,
        verificationStatus,
      },
      update: {
        entrancia: row.entrancia ?? undefined,
        externalCode: row.externalCode ?? undefined,
        sourceUrl: args.sourceUrl,
        verificationStatus,
      },
    });
    result.districts++;

    for (const code of row.municipalityIbgeCodes) {
      const municipality = await prisma.municipality.findUnique({ where: { ibgeCode: code } });
      if (!municipality) {
        result.unknownIbgeCodes.push(code);
        continue;
      }
      await tdb.districtMunicipality.upsert({
        where: {
          districtId_municipalityId: { districtId: district.id, municipalityId: municipality.id },
        },
        create: {
          districtId: district.id,
          municipalityId: municipality.id,
          sourceUrl: args.sourceUrl,
          verifiedAt: verificationStatus === 'verified' ? new Date() : null,
        },
        update: { sourceUrl: args.sourceUrl },
      });
      result.links++;
      touchedMunicipalities.add(municipality.id);
    }

    if (row.unitName) {
      const existingUnit = await tdb.judicialUnit.findFirst({
        where: { districtId: district.id, name: row.unitName },
      });
      if (!existingUnit) {
        await tdb.judicialUnit.create({
          data: {
            districtId: district.id,
            kind: row.unitKind ?? 'forum',
            name: row.unitName,
            address: row.unitAddress ?? null,
            officialUrl: row.officialUrl ?? null,
            sourceUrl: args.sourceUrl,
            verificationStatus,
          },
        });
        result.units++;
      }
    }
  }

  for (const id of touchedMunicipalities) {
    await recomputeCoverage(id).catch(() => undefined);
  }
  return result;
}

/**
 * Registra instituição municipal COM evidência (20.2). Sem sourceUrl não
 * registra; verified só com domínio oficial ou confirmação explícita.
 */
export async function registerInstitution(args: {
  municipalityId: string;
  branch: string;
  kind: string;
  name: string;
  officialUrl?: string;
  sourceUrl: string;
  evidence?: string;
  confirmVerified?: boolean;
}): Promise<Record<string, unknown>> {
  if (!args.sourceUrl) throw new Error('sourceUrl (evidência) é obrigatória.');
  const verified =
    args.confirmVerified === true ||
    (args.officialUrl ? isOfficialJudiciarySource(args.officialUrl) : false);
  const existing = await tdb.municipalInstitution.findFirst({
    where: { municipalityId: args.municipalityId, kind: args.kind, name: args.name },
  });
  const data = {
    municipalityId: args.municipalityId,
    branch: args.branch,
    kind: args.kind,
    name: args.name,
    officialUrl: args.officialUrl ?? null,
    sourceUrl: args.sourceUrl,
    verificationStatus: verified ? 'verified' : 'unverified',
    evidence: args.evidence ?? null,
    verifiedAt: verified ? new Date() : null,
  };
  const row = existing
    ? await tdb.municipalInstitution.update({ where: { id: existing.id }, data })
    : await tdb.municipalInstitution.create({ data });
  await recomputeCoverage(args.municipalityId).catch(() => undefined);
  return row;
}
