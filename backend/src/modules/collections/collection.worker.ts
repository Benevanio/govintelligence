import { randomUUID } from 'crypto';
import { prisma } from '../../database/prisma';
import { env } from '../../config/env';
import { collectionQueue } from './collection.queue';
import { PortoDaFolhaAdapter } from '../../adapters/porto-da-folha.adapter';
import { GenericMunicipalAdapter } from '../../adapters/generic-municipal.adapter';
import { PncpAdapter } from '../../adapters/pncp.adapter';
import { revenueFields } from '../../lib/revenue';
import { PortalError } from '../../lib/portal/portal-error';
import { diffFields, recordChangeEvents } from '../change-events/change-events';

const INTERRUPTED_AFTER_MS = 2 * 60 * 60 * 1000;

export class CollectionWorker {
  private intervalId?: NodeJS.Timeout;
  private polling = false;

  constructor() {
    collectionQueue.onProcess(this.processCollection.bind(this));
  }

  start() {
    this.intervalId = setInterval(() => void this.poll(), env.collection.pollIntervalMs);
    console.log(
      `[COLLECTION_WORKER] iniciado concurrency=${env.collection.concurrency} pollIntervalMs=${env.collection.pollIntervalMs}`
    );
    void this.closeInterrupted().catch((err) => console.error('[COLLECTION_WORKER_ERROR]', err));
    void this.poll();
  }

  /** Processo encerrado no meio deixa a coleta "rodando" para sempre. */
  private async closeInterrupted() {
    await prisma.collection.updateMany({
      where: { status: 'running', startedAt: { lt: new Date(Date.now() - INTERRUPTED_AFTER_MS) } },
      data: {
        status: 'error',
        finishedAt: new Date(),
        errorMessage: 'Coleta interrompida antes de terminar. Os registros já salvos foram mantidos.',
      },
    });
  }

  stop() {
    if (this.intervalId) clearInterval(this.intervalId);
    console.log('[COLLECTION_WORKER] parado');
  }

  private async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      const { running, pending, concurrency } = collectionQueue.stats();
      const slots = concurrency - running - pending;
      if (slots <= 0) return;

      const candidates = await prisma.collection.findMany({
        where: { status: 'pending' },
        orderBy: { createdAt: 'asc' },
        take: slots,
        select: { id: true },
      });

      for (const collection of candidates) {
        collectionQueue.add(collection.id);
      }
    } catch (err) {
      console.error('[COLLECTION_WORKER_ERROR] falha no poll:', err);
    } finally {
      this.polling = false;
    }
  }

  private async processCollection(collectionId: string) {
    const claimed = await prisma.collection.updateMany({
      where: { id: collectionId, status: 'pending' },
      data: { status: 'running', startedAt: new Date(), progress: 0, currentStep: 'Iniciando coleta...' },
    });

    if (claimed.count === 0) return;

    const collection = await prisma.collection.findUnique({
      where: { id: collectionId },
      include: { municipality: true },
    });

    if (!collection) return;

    const correlationId = randomUUID();

    await this.log(collectionId, 'info', `Iniciando coleta para ${collection.municipality.city}/${collection.municipality.state} (correlationId=${correlationId})`);
    await this.log(collectionId, 'info', `Período: ${collection.year} | Meses: ${collection.months.join(', ')}`);

    try {
      const adapter = this.selectAdapter(collection.municipality);

      await this.log(collectionId, 'info', `Adaptador selecionado: ${adapter.name}`);

      await this.updateProgress(collectionId, 5, 'Descobrindo capacidades do portal...');
      const capabilities = await adapter.discover();
      await this.log(collectionId, 'info', `Capacidades: ${JSON.stringify(capabilities)}`);

      await this.updateProgress(collectionId, 15, 'Coletando licitações...');
      const collectOptions = {
        year: collection.year,
        months: collection.months,
        correlationId,
      };
      const procurements = await adapter.collectProcurements(collection.municipality, collectOptions);

      // PNCP é a fonte nacional primária de contratações/contratos e
      // complementa o portal municipal (que nem sempre publica tudo).
      // Só roda com código IBGE, senão o filtro seria só por UF.
      const pncp = collection.municipality.ibgeCode ? new PncpAdapter() : null;
      let pncpFailed = false;
      if (pncp) {
        try {
          const pncpProcurements = await pncp.collectProcurements(
            collection.municipality,
            collectOptions
          );
          await this.log(collectionId, 'info', `${pncpProcurements.length} contratações encontradas no PNCP`);
          procurements.push(...pncpProcurements);
        } catch (err) {
          pncpFailed = true;
          await this.log(collectionId, 'warn', `Coleta PNCP (licitações) indisponível: ${err}`);
        }
      }

      await this.log(collectionId, 'info', `${procurements.length} licitações encontradas`);

      let recordsNew = 0;
      let recordsUpdated = 0;
      let recordsError = 0;

      await this.updateProgress(collectionId, 40, `Salvando ${procurements.length} licitações...`);
      for (const proc of procurements) {
        try {
          const existing = proc.externalId
            ? await prisma.procurement.findFirst({
                where: { municipalityId: collection.municipalityId, externalId: proc.externalId },
              })
            : null;

          const { supplierName, supplierDocument, ...procData } = proc;
          const revenue = revenueFields(proc);
          const data = { ...procData, ...(revenue.isRevenue && revenue), collectedAt: new Date() };
          if (existing) {
            await recordChangeEvents({
              municipalityId: collection.municipalityId,
              entityType: 'procurement',
              entityId: existing.id,
              externalId: proc.externalId,
              source: proc.externalId?.startsWith('PNCP:') ? 'PNCP' : adapter.name,
              changes: diffFields(
                existing as unknown as Record<string, unknown>,
                data as unknown as Record<string, unknown>,
                ['status', 'estimatedValue', 'awardedValue', 'object', 'modality']
              ),
            });
            await prisma.procurement.update({ where: { id: existing.id }, data });
            recordsUpdated++;
          } else {
            await prisma.procurement.create({
              data: { ...data, municipalityId: collection.municipalityId },
            });
            recordsNew++;
          }
          void supplierName;
          void supplierDocument;
        } catch (err) {
          recordsError++;
          await this.log(collectionId, 'error', `Erro ao salvar licitação: ${err}`);
        }
      }

      const municipalityRef = {
        ...collection.municipality,
        organCnpjs: await this.syncOrgans(collection.municipalityId, procurements),
      };

      let contractsNew = 0;
      let contractsFound = 0;
      try {
        await this.updateProgress(collectionId, 60, 'Coletando contratos...');
        const contracts = await adapter.collectContracts(collection.municipality, collectOptions);

        if (pncp) {
          try {
            const pncpContracts = await pncp.collectContracts(
              municipalityRef,
              collectOptions
            );
            await this.log(collectionId, 'info', `${pncpContracts.length} contratos encontrados no PNCP`);
            contracts.push(...pncpContracts);
          } catch (err) {
            pncpFailed = true;
            await this.log(collectionId, 'warn', `Coleta PNCP (contratos) indisponível: ${err}`);
          }
        }

        contractsFound = contracts.length;
        await this.log(collectionId, 'info', `${contracts.length} contratos encontrados`);

        for (const contract of contracts) {
          try {
            const existing = contract.externalId
              ? await prisma.contract.findFirst({
                  where: { municipalityId: collection.municipalityId, externalId: contract.externalId },
                })
              : null;

            const { supplierName, supplierDocument, procurementExternalId, ...contractData } = contract;
            const supplierId =
              contractData.supplierId ??
              (await this.upsertSupplier(supplierName, supplierDocument));
            const procurement = procurementExternalId
              ? await prisma.procurement.findFirst({
                  where: { municipalityId: collection.municipalityId, externalId: procurementExternalId },
                  select: { id: true },
                })
              : null;
            const data = {
              ...contractData,
              ...revenueFields(contractData),
              ...(procurement ? { procurementId: procurement.id } : {}),
              ...(supplierId ? { supplierId } : {}),
              collectedAt: new Date(),
            };
            if (!existing) {
              await prisma.contract.create({
                data: { ...data, municipalityId: collection.municipalityId },
              });
              contractsNew++;
              recordsNew++;
            } else {
              await recordChangeEvents({
                municipalityId: collection.municipalityId,
                entityType: 'contract',
                entityId: existing.id,
                externalId: contract.externalId,
                source: contract.externalId?.startsWith('PNCP:') ? 'PNCP' : adapter.name,
                changes: diffFields(
                  existing as unknown as Record<string, unknown>,
                  data as unknown as Record<string, unknown>,
                  ['status', 'initialValue', 'currentValue', 'object', 'endDate']
                ),
              });
              await prisma.contract.update({ where: { id: existing.id }, data });
              recordsUpdated++;
            }
          } catch (err) {
            recordsError++;
            await this.log(collectionId, 'error', `Erro ao salvar contrato ${contract.externalId ?? ''}: ${err}`);
          }
        }
      } catch (err) {
        await this.log(collectionId, 'warn', `Coleta de contratos não disponível: ${err}`);
      }

      await prisma.$executeRaw`
        UPDATE procurements p SET "isRevenue" = true, "revenueBasis" = 'contract'
         WHERE p."municipalityId" = ${collection.municipalityId} AND NOT p."isRevenue"
           AND EXISTS (SELECT 1 FROM contracts c WHERE c."procurementId" = p.id AND c."isRevenue")
           AND NOT EXISTS (SELECT 1 FROM contracts c WHERE c."procurementId" = p.id AND NOT c."isRevenue")`;

      const warnings = pncp?.warnings ?? [];
      for (const warning of warnings) await this.log(collectionId, 'warn', `PNCP parcial — ${warning}`);

      await prisma.source.create({
        data: {
          municipalityId: collection.municipalityId,
          type: capabilities.type,
          url: collection.municipality.transparencyPortalUrl,
          collectedAt: new Date(),
          status: pncpFailed ? 'error' : 'success',
          errorMessage: pncpFailed ? 'PNCP não respondeu a toda a coleta; dados anteriores preservados.' : null,
          metadata: {
            procurements: procurements.length,
            contracts: contractsFound,
            contractsNew,
            warnings: warnings.length,
            year: collection.year,
            months: collection.months,
          },
        },
      });

      await this.updateProgress(collectionId, 90, 'Finalizando...');

      const totalFound = procurements.length + contractsFound;
      const partial = pncpFailed || warnings.length > 0;

      await prisma.collection.update({
        where: { id: collectionId },
        data: {
          status: 'done',
          progress: 100,
          currentStep: partial ? 'Concluído com falhas na fonte' : 'Concluído',
          errorMessage: partial
            ? pncpFailed
              ? 'O PNCP não respondeu a parte da coleta. Os dados já armazenados foram mantidos.'
              : `${warnings.length} consulta(s) ao PNCP sem resposta. O que chegou foi salvo.`
            : null,
          recordsFound: totalFound,
          recordsNew,
          recordsUpdated,
          recordsError,
          finishedAt: new Date(),
        },
      });

      await this.log(collectionId, 'info', `Coleta concluída. Novos: ${recordsNew}, Atualizados: ${recordsUpdated}, Erros: ${recordsError}`);

      await prisma.systemLog.create({
        data: {
          level: 'info',
          action: 'COLLECTION_DONE',
          message: `Collection completed for ${collection.municipality.city}`,
          data: { collectionId, recordsFound: totalFound, recordsNew, recordsUpdated, recordsError },
        },
      });
    } catch (err) {
      const isPortal = err instanceof PortalError;
      const errorCode = isPortal ? err.code : 'INTERNAL_ERROR';
      const errorMessage = isPortal
        ? `${err.code}: ${err.message} (portal=${err.portal} endpoint=${err.endpoint} duration=${Math.round(err.durationMs)}ms attempt=${err.attempt})`
        : err instanceof Error
          ? err.message
          : String(err);

      await this.log(collectionId, 'error', `Erro fatal: ${errorMessage}`);

      await prisma.collection.update({
        where: { id: collectionId },
        data: {
          status: 'error',
          progress: 0,
          errorMessage,
          finishedAt: new Date(),
        },
      });

      await prisma.systemLog.create({
        data: {
          level: 'error',
          action: 'COLLECTION_ERROR',
          message: `Collection failed for municipality ${collection.municipalityId}`,
          data: {
            collectionId,
            correlationId,
            errorCode,
            error: errorMessage,
            ...(isPortal ? { portal: err.toJSON() } : {}),
          },
        },
      });
    }
  }

  /** Registra os órgãos municipais vistos nas licitações e devolve os CNPJs conhecidos. */
  private async syncOrgans(
    municipalityId: string,
    procurements: Array<{ rawData?: Record<string, unknown>; sourceUrl?: string }>
  ): Promise<string[]> {
    const seen = new Map<string, { name: string; sourceUrl?: string }>();
    for (const { rawData, sourceUrl } of procurements) {
      const organ = rawData?.orgaoEntidade as { cnpj?: string; razaoSocial?: string } | undefined;
      if (organ?.cnpj && organ.razaoSocial && !seen.has(organ.cnpj)) {
        seen.set(organ.cnpj, { name: organ.razaoSocial, sourceUrl });
      }
    }
    for (const [cnpj, { name, sourceUrl }] of seen) {
      const data = { name, type: organType(name), sourceUrl, collectedAt: new Date() };
      await prisma.organUnit.upsert({
        where: { municipalityId_cnpj: { municipalityId, cnpj } },
        update: data,
        create: { municipalityId, cnpj, ...data },
      });
    }
    const known = await prisma.organUnit.findMany({
      where: { municipalityId, cnpj: { not: null } },
      select: { cnpj: true },
    });
    return known.map((o) => o.cnpj as string);
  }

  private async upsertSupplier(
    name?: string,
    document?: string
  ): Promise<string | undefined> {
    if (!name && !document) return undefined;
    if (document) {
      const supplier = await prisma.supplier.upsert({
        where: { document },
        update: name ? { name } : {},
        create: { name: name ?? document, document },
      });
      return supplier.id;
    }
    const existing = await prisma.supplier.findFirst({ where: { name } });
    if (existing) return existing.id;
    const created = await prisma.supplier.create({ data: { name: name as string } });
    return created.id;
  }

  private selectAdapter(municipality: { transparencyPortalUrl: string | null; city: string }) {
    const url = municipality.transparencyPortalUrl || '';

    if (url.includes('portodafolha.se.gov.br')) {
      return new PortoDaFolhaAdapter();
    }

    return new GenericMunicipalAdapter();
  }

  private async updateProgress(collectionId: string, progress: number, step: string) {
    await prisma.collection.update({
      where: { id: collectionId },
      data: { progress, currentStep: step },
    });
  }

  private async log(collectionId: string, level: string, message: string) {
    await prisma.collectionLog.create({
      data: { collectionId, level, message },
    });
    console.log(`[Collection ${collectionId.slice(0, 8)}] [${level.toUpperCase()}] ${message}`);
  }
}

export function organType(name: string): string {
  const plain = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\bcamara\b/.test(plain)) return 'camara';
  if (/\bfundo\b/.test(plain)) return 'fundo';
  if (/^(municipio|prefeitura)\b/.test(plain)) return 'prefeitura';
  if (/\b(autarquia|instituto|servico autonomo|saae)\b/.test(plain)) return 'autarquia';
  return 'outro';
}
