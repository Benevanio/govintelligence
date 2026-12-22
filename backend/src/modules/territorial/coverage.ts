import { prisma } from '../../database/prisma';
import { tdb } from './db';
import { COVERAGE_LABELS, type CoverageStatus } from './types';

/**
 * Matriz de cobertura territorial (20.5). O percentual é COMPROVADO:
 * calculado só de evidências persistidas (instituições verificadas, fontes
 * identificadas/integradas/funcionando, comarca vinculada). Município apenas
 * cadastrado na base IBGE é "mapped" com percentual baixo — nunca
 * "monitorado" por estar cadastrado.
 */

export interface CoverageEvidence {
  /** Município existe na base territorial oficial (IBGE). */
  territorialRegistered: boolean;
  prefeituraIdentified: boolean;
  camaraIdentified: boolean;
  transparencyIdentified: boolean;
  diarioIdentified: boolean;
  procurementsIdentified: boolean;
  contractsIdentified: boolean;
  apisIdentified: boolean;
  courtIdentified: boolean;
  districtIdentified: boolean;
  sourcesAvailable: number;
  sourcesIntegrated: number;
  sourcesWorking: number;
  /** Fontes aguardando validação (descobertas, não confirmadas). */
  sourcesPendingValidation: number;
  /** Todas as fontes identificadas estão indisponíveis agora. */
  allSourcesUnavailable: boolean;
  /** Verificação concluiu que a fonte não existe (evidência, não chute). */
  sourceNonexistent: boolean;
  lastCollectionAt?: Date | null;
  lastVerificationAt?: Date | null;
}

export interface CoverageResult {
  status: CoverageStatus;
  statusLabel: string;
  coveragePercent: number;
  pending: string[];
}

/** Pesos do percentual comprovado (somam 100). */
const WEIGHTS = {
  territorial: 10,
  prefeitura: 10,
  camara: 10,
  transparency: 15,
  diario: 5,
  procurements: 10,
  contracts: 10,
  apis: 5,
  court: 5,
  district: 5,
  integrated: 10,
  working: 5,
} as const;

export function computeCoverage(ev: CoverageEvidence): CoverageResult {
  const pending: string[] = [];
  let percent = 0;
  const add = (ok: boolean, weight: number, label: string) => {
    if (ok) percent += weight;
    else pending.push(label);
  };

  add(ev.territorialRegistered, WEIGHTS.territorial, 'Cadastro territorial IBGE');
  add(ev.prefeituraIdentified, WEIGHTS.prefeitura, 'Prefeitura identificada');
  add(ev.camaraIdentified, WEIGHTS.camara, 'Câmara identificada');
  add(ev.transparencyIdentified, WEIGHTS.transparency, 'Portal da transparência identificado');
  add(ev.diarioIdentified, WEIGHTS.diario, 'Diário oficial identificado');
  add(ev.procurementsIdentified, WEIGHTS.procurements, 'Licitações identificadas');
  add(ev.contractsIdentified, WEIGHTS.contracts, 'Contratos identificados');
  add(ev.apisIdentified, WEIGHTS.apis, 'APIs identificadas');
  add(ev.courtIdentified, WEIGHTS.court, 'Tribunal competente identificado');
  add(ev.districtIdentified, WEIGHTS.district, 'Comarca identificada');
  add(ev.sourcesIntegrated > 0, WEIGHTS.integrated, 'Fonte integrada');
  add(ev.sourcesWorking > 0, WEIGHTS.working, 'Fonte funcionando em coleta real');

  let status: CoverageStatus;
  if (!ev.territorialRegistered && ev.sourcesAvailable === 0) {
    status = 'not_mapped';
  } else if (ev.sourcesWorking > 0 && ev.sourcesIntegrated > 0) {
    status = 'monitoring_operational';
  } else if (ev.sourcesIntegrated > 0) {
    status = 'integrated';
  } else if (ev.sourceNonexistent && ev.sourcesAvailable === 0) {
    status = 'source_nonexistent';
  } else if (ev.allSourcesUnavailable && ev.sourcesAvailable > 0) {
    status = 'source_unavailable';
  } else if (ev.sourcesAvailable > 0 && ev.sourcesPendingValidation === ev.sourcesAvailable) {
    status = 'awaiting_validation';
  } else if (ev.sourcesAvailable > 0) {
    // Fonte identificada mas integração ainda não concluída. Se já existe
    // trabalho de integração registrado (coleta tentada), é "em
    // desenvolvimento"; senão, apenas "fonte identificada".
    status = ev.lastCollectionAt ? 'integration_in_development' : 'source_identified';
  } else {
    status = 'mapped';
  }

  return {
    status,
    statusLabel: COVERAGE_LABELS[status],
    coveragePercent: Math.round(percent * 10) / 10,
    pending,
  };
}

/** Recalcula e persiste a cobertura de um município a partir do banco. */
export async function recomputeCoverage(municipalityId: string): Promise<CoverageResult> {
  const municipality = await prisma.municipality.findUnique({ where: { id: municipalityId } });
  if (!municipality) throw new Error('Município não encontrado.');

  const [institutions, sources, districtLinks] = await Promise.all([
    tdb.municipalInstitution.findMany({ where: { municipalityId } }),
    tdb.territorialSource.findMany({ where: { municipalityId } }),
    tdb.districtMunicipality.findMany({
      where: { municipalityId },
      include: { district: { include: { court: true } } },
    }),
  ]);

  const verifiedKinds = new Set(
    institutions
      .filter((i) => i.verificationStatus === 'verified')
      .map((i) => String(i.kind))
  );
  const identifiedKinds = new Set(
    sources
      .filter((s) => !['pending_validation', 'unverified', 'nonexistent'].includes(String(s.status)))
      .map((s) => String(s.kind))
  );
  const integrated = sources.filter((s) =>
    ['integrated', 'monitoring_operational'].includes(String(s.status))
  );
  const working = sources.filter(
    (s) => s.status === 'monitoring_operational' && s.lastCollectedAt
  );
  const lastCollected = sources
    .map((s) => (s.lastCollectedAt ? new Date(s.lastCollectedAt as string) : null))
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  const lastChecked = sources
    .map((s) => (s.lastCheckedAt ? new Date(s.lastCheckedAt as string) : null))
    .filter((d): d is Date => !!d)
    .sort((a, b) => b.getTime() - a.getTime())[0];

  // Bases nacionais também são fontes do município quando já trouxeram dado dele.
  const [procurement, contract, fiscal] = await Promise.all([
    prisma.procurement.findFirst({ where: { municipalityId }, select: { collectedAt: true } }),
    prisma.contract.findFirst({ where: { municipalityId }, select: { collectedAt: true } }),
    prisma.fiscalReport.findFirst({ where: { municipalityId }, select: { collectedAt: true } }),
  ]);
  const national = [procurement ?? contract, fiscal].filter((r) => r !== null).length;

  const evidence: CoverageEvidence = {
    territorialRegistered: Boolean(
      (municipality as Record<string, unknown>).territorialSyncedAt || municipality.ibgeCode
    ),
    prefeituraIdentified:
      verifiedKinds.has('prefeitura') || identifiedKinds.has('prefeitura_site'),
    camaraIdentified: verifiedKinds.has('camara') || identifiedKinds.has('camara_site'),
    transparencyIdentified:
      identifiedKinds.has('transparencia') || Boolean(municipality.transparencyPortalUrl),
    diarioIdentified: identifiedKinds.has('diario_oficial'),
    procurementsIdentified: identifiedKinds.has('licitacoes') || procurement !== null,
    contractsIdentified: identifiedKinds.has('contratos') || contract !== null,
    apisIdentified: identifiedKinds.has('api') || Boolean(municipality.apiUrl) || national > 0,
    courtIdentified: verifiedKinds.has('tribunal_justica') || districtLinks.length > 0,
    districtIdentified: districtLinks.length > 0,
    sourcesAvailable: sources.filter((s) => s.status !== 'nonexistent').length + national,
    sourcesIntegrated: integrated.length + national,
    sourcesWorking: working.length + national,
    sourcesPendingValidation: sources.filter((s) => s.status === 'pending_validation').length,
    allSourcesUnavailable:
      national === 0 && sources.length > 0 && sources.every((s) => s.status === 'unavailable'),
    sourceNonexistent: national === 0 && sources.length > 0 && sources.every((s) => s.status === 'nonexistent'),
    lastCollectionAt: lastCollected ?? null,
    lastVerificationAt: lastChecked ?? null,
  };

  const result = computeCoverage(evidence);
  const data = {
    status: result.status,
    prefeituraIdentified: evidence.prefeituraIdentified,
    camaraIdentified: evidence.camaraIdentified,
    transparencyIdentified: evidence.transparencyIdentified,
    diarioIdentified: evidence.diarioIdentified,
    procurementsIdentified: evidence.procurementsIdentified,
    contractsIdentified: evidence.contractsIdentified,
    apisIdentified: evidence.apisIdentified,
    courtIdentified: evidence.courtIdentified,
    districtIdentified: evidence.districtIdentified,
    sourcesAvailable: evidence.sourcesAvailable,
    sourcesIntegrated: evidence.sourcesIntegrated,
    sourcesWorking: evidence.sourcesWorking,
    coveragePercent: result.coveragePercent,
    pending: result.pending,
    lastCollectionAt: evidence.lastCollectionAt,
    lastVerificationAt: evidence.lastVerificationAt,
    computedAt: new Date(),
  };
  await tdb.coverageRecord.upsert({
    where: { municipalityId },
    create: { municipalityId, ...data },
    update: data,
  });
  return result;
}
