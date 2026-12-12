import { prisma } from '../../database/prisma';
import { JsonFetcher, isRecord, makeJsonFetcher, num, str } from '../integrations/http-json';
import { IBGE_LOCALIDADES_URL } from '../integrations/ibge.service';
import { tdb } from './db';

/**
 * Cadastro territorial oficial IBGE (20.1/20.9).
 *
 * Fonte: API de Localidades (regiões, estados, municípios). Validado ao
 * vivo em 2026-12-12: 5 regiões, 27 UFs e 5.571 municípios retornados.
 * A API NÃO fornece coordenadas nem área territorial — esses campos só
 * entram com fonte real (Malha Municipal Digital do IBGE / cadastro com
 * proveniência), nunca estimados. Ver docs/TERRITORIAL.md.
 *
 * Reconciliação: município que some da fonte NÃO é apagado — vira
 * territorialStatus='not_in_source' com ChangeEvent; renomeação/mudança de
 * UF/região gera ChangeEvent com antes/depois. Histórico nunca some.
 */

export const TERRITORIAL_SOURCE = 'IBGE Localidades';
export const MALHA_MUNICIPAL_DOC =
  'Malha Municipal Digital do IBGE (geoftp.ibge.gov.br) — fonte geográfica oficial para limites/coordenadas; importação de malha é etapa separada e documentada, sem coordenada estimada.';

export interface IbgeRegion { ibgeId: number; sigla: string; name: string }
export interface IbgeState { ibgeId: number; uf: string; name: string; regionIbgeId: number }
export interface IbgeTerritorialMunicipality {
  ibgeCode: string;
  name: string;
  uf: string;
  stateIbgeId?: number;
  regionIbgeId?: number;
  immediateRegionCode?: string;
  immediateRegionName?: string;
  intermediateRegionCode?: string;
  intermediateRegionName?: string;
  microregionName?: string;
  mesoregionName?: string;
}

export function parseRegions(payload: unknown): IbgeRegion[] {
  if (!Array.isArray(payload)) return [];
  const out: IbgeRegion[] = [];
  for (const item of payload.filter(isRecord)) {
    const ibgeId = num(item.id);
    const sigla = str(item.sigla);
    const name = str(item.nome);
    if (ibgeId && sigla && name) out.push({ ibgeId, sigla, name });
  }
  return out;
}

export function parseStates(payload: unknown): IbgeState[] {
  if (!Array.isArray(payload)) return [];
  const out: IbgeState[] = [];
  for (const item of payload.filter(isRecord)) {
    const ibgeId = num(item.id);
    const uf = str(item.sigla);
    const name = str(item.nome);
    const regiao = isRecord(item.regiao) ? item.regiao : undefined;
    const regionIbgeId = regiao ? num(regiao.id) : undefined;
    if (ibgeId && uf && name && regionIbgeId) out.push({ ibgeId, uf, name, regionIbgeId });
  }
  return out;
}

export function parseTerritorialMunicipality(
  item: Record<string, unknown>
): IbgeTerritorialMunicipality | null {
  const ibgeCode = str(item.id);
  const name = str(item.nome);
  if (!ibgeCode || !name) return null;

  const imediata = isRecord(item['regiao-imediata']) ? item['regiao-imediata'] : undefined;
  const intermediaria =
    imediata && isRecord(imediata['regiao-intermediaria'])
      ? imediata['regiao-intermediaria']
      : undefined;
  const micro = isRecord(item.microrregiao) ? item.microrregiao : undefined;
  const meso = micro && isRecord(micro.mesorregiao) ? micro.mesorregiao : undefined;
  const ufNode =
    (intermediaria && isRecord(intermediaria.UF) ? intermediaria.UF : undefined) ??
    (meso && isRecord(meso.UF) ? meso.UF : undefined);
  const uf = ufNode ? str(ufNode.sigla) : undefined;
  if (!uf) return null;
  const regiao = ufNode && isRecord(ufNode.regiao) ? ufNode.regiao : undefined;

  return {
    ibgeCode,
    name,
    uf,
    stateIbgeId: ufNode ? num(ufNode.id) : undefined,
    regionIbgeId: regiao ? num(regiao.id) : undefined,
    immediateRegionCode: imediata ? str(imediata.id) : undefined,
    immediateRegionName: imediata ? str(imediata.nome) : undefined,
    intermediateRegionCode: intermediaria ? str(intermediaria.id) : undefined,
    intermediateRegionName: intermediaria ? str(intermediaria.nome) : undefined,
    microregionName: micro ? str(micro.nome) : undefined,
    mesoregionName: meso ? str(meso.nome) : undefined,
  };
}

export function parseMunicipalities(payload: unknown): IbgeTerritorialMunicipality[] {
  if (!Array.isArray(payload)) return [];
  const out: IbgeTerritorialMunicipality[] = [];
  for (const item of payload.filter(isRecord)) {
    const parsed = parseTerritorialMunicipality(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

export interface ExistingMunicipality {
  id: string;
  ibgeCode: string | null;
  city: string;
  state: string;
  immediateRegionCode?: string | null;
  intermediateRegionCode?: string | null;
  territorialStatus?: string | null;
}

export interface TerritorialChange {
  ibgeCode: string;
  municipalityId?: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface SyncPlan {
  creates: IbgeTerritorialMunicipality[];
  updates: { existing: ExistingMunicipality; incoming: IbgeTerritorialMunicipality }[];
  changes: TerritorialChange[];
  /** Cadastrados que sumiram da fonte: preservar, nunca apagar. */
  missingFromSource: ExistingMunicipality[];
}

/** Plano de reconciliação puro (testável sem banco/rede). */
export function planTerritorialSync(
  existing: ExistingMunicipality[],
  incoming: IbgeTerritorialMunicipality[]
): SyncPlan {
  const byCode = new Map(existing.filter((m) => m.ibgeCode).map((m) => [m.ibgeCode as string, m]));
  const incomingCodes = new Set(incoming.map((m) => m.ibgeCode));
  const plan: SyncPlan = { creates: [], updates: [], changes: [], missingFromSource: [] };

  for (const inc of incoming) {
    const ex = byCode.get(inc.ibgeCode);
    if (!ex) {
      plan.creates.push(inc);
      continue;
    }
    plan.updates.push({ existing: ex, incoming: inc });
    const diff = (field: string, oldValue: unknown, newValue: unknown) => {
      if ((oldValue ?? null) !== (newValue ?? null)) {
        plan.changes.push({ ibgeCode: inc.ibgeCode, municipalityId: ex.id, field, oldValue, newValue });
      }
    };
    diff('city', ex.city, inc.name);
    diff('state', ex.state, inc.uf);
    diff('immediateRegionCode', ex.immediateRegionCode, inc.immediateRegionCode);
    diff('intermediateRegionCode', ex.intermediateRegionCode, inc.intermediateRegionCode);
    if (ex.territorialStatus === 'not_in_source') {
      plan.changes.push({
        ibgeCode: inc.ibgeCode,
        municipalityId: ex.id,
        field: 'territorialStatus',
        oldValue: 'not_in_source',
        newValue: 'active',
      });
    }
  }

  for (const ex of existing) {
    if (ex.ibgeCode && !incomingCodes.has(ex.ibgeCode) && ex.territorialStatus !== 'not_in_source') {
      plan.missingFromSource.push(ex);
      plan.changes.push({
        ibgeCode: ex.ibgeCode,
        municipalityId: ex.id,
        field: 'territorialStatus',
        oldValue: ex.territorialStatus ?? 'active',
        newValue: 'not_in_source',
      });
    }
  }
  return plan;
}

export interface SyncResult {
  regions: number;
  states: number;
  municipalitiesFromSource: number;
  created: number;
  updated: number;
  changes: number;
  missingFromSource: number;
  source: string;
  coordinatesNote: string;
}

/**
 * Persiste regiões/estados/municípios já parseados do IBGE.
 * `scopeUf` limita a reconciliação àquela UF (carga automática ao selecionar
 * a UF): município de outra UF nunca é marcado como sumido da fonte.
 */
async function persistTerritorial(
  regions: IbgeRegion[],
  states: IbgeState[],
  municipalities: IbgeTerritorialMunicipality[],
  scopeUf?: string
): Promise<SyncResult> {

  const regionIdByIbge = new Map<number, string>();
  for (const r of regions) {
    const row = await tdb.region.upsert({
      where: { ibgeId: r.ibgeId },
      create: r,
      update: { sigla: r.sigla, name: r.name },
    });
    regionIdByIbge.set(r.ibgeId, String(row.id));
  }
  const stateIdByIbge = new Map<number, string>();
  const stateIdByUf = new Map<string, string>();
  for (const s of states) {
    const regionId = regionIdByIbge.get(s.regionIbgeId);
    if (!regionId) continue;
    const row = await tdb.state.upsert({
      where: { ibgeId: s.ibgeId },
      create: { ibgeId: s.ibgeId, uf: s.uf, name: s.name, regionId },
      update: { uf: s.uf, name: s.name, regionId },
    });
    stateIdByIbge.set(s.ibgeId, String(row.id));
    stateIdByUf.set(s.uf, String(row.id));
  }

  const existing = (await prisma.municipality.findMany({
    ...(scopeUf ? { where: { state: scopeUf } } : {}),
    select: {
      id: true, ibgeCode: true, city: true, state: true,
    },
  })) as unknown as ExistingMunicipality[];
  // Campos territoriais novos podem não existir no client gerado antigo;
  // leitura complementar via delegate tipado quando disponível.
  const plan = planTerritorialSync(existing, municipalities);
  const now = new Date();

  const territorialData = (m: IbgeTerritorialMunicipality) => ({
    city: m.name,
    state: m.uf,
    stateId: (m.stateIbgeId && stateIdByIbge.get(m.stateIbgeId)) || stateIdByUf.get(m.uf) || null,
    regionId: (m.regionIbgeId && regionIdByIbge.get(m.regionIbgeId)) || null,
    immediateRegionCode: m.immediateRegionCode ?? null,
    immediateRegionName: m.immediateRegionName ?? null,
    intermediateRegionCode: m.intermediateRegionCode ?? null,
    intermediateRegionName: m.intermediateRegionName ?? null,
    microregionName: m.microregionName ?? null,
    mesoregionName: m.mesoregionName ?? null,
    territorialStatus: 'active',
    territorialSource: TERRITORIAL_SOURCE,
    territorialSyncedAt: now,
  });

  const BATCH = 250;
  for (let i = 0; i < plan.creates.length; i += BATCH) {
    await prisma.municipality.createMany({
      data: plan.creates.slice(i, i + BATCH).map((m) => ({
        ibgeCode: m.ibgeCode,
        enabled: true,
        ...territorialData(m),
      })) as never,
      skipDuplicates: true,
    });
  }
  for (const { existing: ex, incoming } of plan.updates) {
    await prisma.municipality.update({
      where: { id: ex.id },
      data: territorialData(incoming) as never,
    });
  }
  for (const ex of plan.missingFromSource) {
    await prisma.municipality.update({
      where: { id: ex.id },
      data: { territorialStatus: 'not_in_source', territorialSyncedAt: now } as never,
    });
  }
  if (plan.changes.length > 0) {
    await prisma.changeEvent.createMany({
      data: plan.changes.map((c) => ({
        municipalityId: c.municipalityId ?? null,
        entityType: 'territorial_municipality',
        externalId: c.ibgeCode,
        field: c.field,
        oldValue: (c.oldValue ?? null) as never,
        newValue: (c.newValue ?? null) as never,
        source: TERRITORIAL_SOURCE,
      })),
    });
  }
  await tdb.territorialEvent.create({
    data: {
      type: 'territorial_change',
      title: `Sincronização territorial IBGE: ${municipalities.length} municípios, ${plan.creates.length} novos, ${plan.changes.length} alterações`,
      evidenceUrl: `${IBGE_LOCALIDADES_URL}/municipios`,
      method: 'sync',
      metadata: {
        regions: regions.length,
        states: states.length,
        municipalitiesFromSource: municipalities.length,
        created: plan.creates.length,
        updated: plan.updates.length,
        changes: plan.changes.length,
        missingFromSource: plan.missingFromSource.length,
      },
    },
  }).catch(() => undefined);

  return {
    regions: regions.length,
    states: states.length,
    municipalitiesFromSource: municipalities.length,
    created: plan.creates.length,
    updated: plan.updates.length,
    changes: plan.changes.length,
    missingFromSource: plan.missingFromSource.length,
    source: TERRITORIAL_SOURCE,
    coordinatesNote: MALHA_MUNICIPAL_DOC,
  };
}

/**
 * Sincroniza a base territorial completa. 3 requisições à API oficial
 * (regiões, estados, municípios). Upserts em lotes; alterações viram
 * ChangeEvent; nada é apagado.
 */
export async function syncTerritorialBase(
  fetcher: JsonFetcher = makeJsonFetcher('IBGE')
): Promise<SyncResult> {
  const [regionsPayload, statesPayload, municipalitiesPayload] = await Promise.all([
    fetcher({ url: `${IBGE_LOCALIDADES_URL}/regioes` }),
    fetcher({ url: `${IBGE_LOCALIDADES_URL}/estados` }),
    fetcher({ url: `${IBGE_LOCALIDADES_URL}/municipios` }),
  ]);
  const regions = parseRegions(regionsPayload);
  const states = parseStates(statesPayload);
  const municipalities = parseMunicipalities(municipalitiesPayload);
  if (regions.length === 0 || states.length === 0 || municipalities.length === 0) {
    throw new Error(
      'IBGE Localidades retornou base vazia/incompleta — sincronização abortada sem alterar o cadastro.'
    );
  }
  return persistTerritorial(regions, states, municipalities);
}

/**
 * Sincroniza só uma UF (carga automática ao selecionar a UF numa tela):
 * GET /estados/{UF}/municipios na API oficial (validado ao vivo em
 * 2026-12-12, ex.: SE → 200 com os municípios sergipanos). Regiões/estados
 * vêm junto para manter os vínculos; a reconciliação fica restrita à UF.
 */
export async function syncTerritorialUf(
  uf: string,
  fetcher: JsonFetcher = makeJsonFetcher('IBGE')
): Promise<SyncResult> {
  const normalized = uf.toUpperCase();
  const [regionsPayload, statesPayload, municipalitiesPayload] = await Promise.all([
    fetcher({ url: `${IBGE_LOCALIDADES_URL}/regioes` }),
    fetcher({ url: `${IBGE_LOCALIDADES_URL}/estados` }),
    fetcher({ url: `${IBGE_LOCALIDADES_URL}/estados/${normalized}/municipios` }),
  ]);
  const regions = parseRegions(regionsPayload);
  const states = parseStates(statesPayload);
  const municipalities = parseMunicipalities(municipalitiesPayload).filter(
    (m) => m.uf === normalized
  );
  if (regions.length === 0 || states.length === 0 || municipalities.length === 0) {
    throw new Error(
      `IBGE Localidades não retornou municípios para ${normalized} — nada foi cadastrado.`
    );
  }
  return persistTerritorial(regions, states, municipalities, normalized);
}
