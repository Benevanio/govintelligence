import { prisma } from '../../database/prisma';
import { readCsvRows } from '../../lib/csv';
import { httpRangeReader, readZipEntry } from '../../lib/remote-zip';

/**
 * Empresas punidas (CEIS e CNEP) — dados abertos da CGU, sem chave.
 *
 * Validado ao vivo em 2026-12-22 (CEIS: 23.499 linhas; CNEP: 1.893). O
 * arquivo diário traz só punições em vigor. Pessoas físicas não são gravadas.
 */

export const SANCTION_REGISTRIES = ['CEIS', 'CNEP'] as const;
export type SanctionRegistry = (typeof SANCTION_REGISTRIES)[number];

const FILES = 'https://dadosabertos-download.cgu.gov.br/PortalDaTransparencia/saida';
const LOOKBACK_DAYS = 7;

export const sanctionsPage = (registry: SanctionRegistry) =>
  `https://portaldatransparencia.gov.br/download-de-dados/${registry.toLowerCase()}`;

export type SanctionsFetcher = (registry: SanctionRegistry) => Promise<string>;

export const fetchLatestSanctions: SanctionsFetcher = async (registry) => {
  let lastError: unknown;
  for (let back = 0; back <= LOOKBACK_DAYS; back++) {
    const day = new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
    const url = `${FILES}/${registry.toLowerCase()}/${day}_${registry}.zip`;
    try {
      const data = await readZipEntry(httpRangeReader(url), (name) => name.endsWith('.csv'));
      if (data) return data.toString('latin1');
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`CGU: nenhum arquivo ${registry} nos últimos ${LOOKBACK_DAYS} dias (${String(lastError)})`);
};

export function parseSanctions(csv: string, registry: SanctionRegistry) {
  const rows = new Map<string, ReturnType<typeof toSanction>>();
  function toSanction(get: (column: string) => string | undefined, code: string, document: string) {
    return {
      registry,
      externalId: `CGU:${code}:${document}`,
      document,
      name: get('NOME DO SANCIONADO'),
      sanctionType: get('CATEGORIA DA SANÇÃO'),
      organ: get('ÓRGÃO SANCIONADOR'),
      startDate: parseDate(get('DATA INÍCIO SANÇÃO')),
      endDate: parseDate(get('DATA FINAL SANÇÃO')),
      sourceUrl: sanctionsPage(registry),
      rawData: {
        scope: get('ABRAGÊNCIA DA SANÇÃO') ?? null,
        process: get('NÚMERO DO PROCESSO') ?? null,
        legalBasis: get('FUNDAMENTAÇÃO LEGAL') ?? null,
      },
    };
  }
  for (const get of readCsvRows(csv)) {
    const code = get('CÓDIGO DA SANÇÃO');
    const document = get('CPF OU CNPJ DO SANCIONADO')?.replace(/\D/g, '');
    if (get('TIPO DE PESSOA') !== 'J' || !code || document?.length !== 14) continue;
    const row = toSanction(get, code, document);
    rows.set(row.externalId, row);
  }
  return [...rows.values()];
}

function parseDate(value?: string): Date | undefined {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value ?? '');
  return match ? new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]))) : undefined;
}

/** Substitui a lista inteira: punição encerrada sai do arquivo e daqui. */
export async function syncSanctions(fetcher: SanctionsFetcher = fetchLatestSanctions): Promise<Record<SanctionRegistry, number>> {
  const counts = { CEIS: 0, CNEP: 0 };
  for (const registry of SANCTION_REGISTRIES) {
    const rows = parseSanctions(await fetcher(registry), registry);
    if (rows.length === 0) throw new Error(`CGU: arquivo ${registry} sem empresas; dados anteriores mantidos.`);
    const collectedAt = new Date();
    await prisma.$transaction(
      async (tx) => {
        await tx.supplierSanction.deleteMany({ where: { registry, externalId: { startsWith: 'CGU:' } } });
        for (let i = 0; i < rows.length; i += 1000) {
          await tx.supplierSanction.createMany({ data: rows.slice(i, i + 1000).map((row) => ({ ...row, collectedAt })) });
        }
      },
      { timeout: 60_000 }
    );
    counts[registry] = rows.length;
  }
  return counts;
}

export async function ensureSanctionsSchedule(): Promise<void> {
  const existing = await prisma.collectionSchedule.findFirst({ where: { kind: 'sanctions_sync' } });
  if (existing) return;
  await prisma.collectionSchedule.create({
    data: { kind: 'sanctions_sync', intervalMinutes: 1440, enabled: true, nextRunAt: new Date() },
  });
}
