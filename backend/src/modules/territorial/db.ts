import { prisma } from '../../database/prisma';

/**
 * Acesso tipado aos delegates da Seção 20.
 *
 * O Prisma Client gerado no ambiente de implementação é anterior a esta
 * fase (o CDN do Prisma está bloqueado por rede aqui, como nas fases
 * anteriores). Os modelos existem no schema.prisma e na migration manual;
 * no Docker do mantenedor, `prisma generate` + `migrate deploy` criam os
 * delegates reais com exatamente estes nomes. A interface abaixo mantém o
 * TypeScript honesto sem fingir que o client local já foi regenerado.
 */
export interface Delegate {
  findMany(args?: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  findUnique(args: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  findFirst(args?: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  create(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  createMany(args: Record<string, unknown>): Promise<{ count: number }>;
  update(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  updateMany(args: Record<string, unknown>): Promise<{ count: number }>;
  upsert(args: Record<string, unknown>): Promise<Record<string, unknown>>;
  count(args?: Record<string, unknown>): Promise<number>;
  groupBy(args: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  aggregate(args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export interface TerritorialDb {
  // Municipality/CollectionSchedule existem no client antigo, mas os campos
  // territoriais (territorialSource etc.) só existem após o generate novo;
  // o delegate genérico mantém as consultas automáticas tipadas sem cast
  // pontual espalhado pelo código.
  municipality: Delegate;
  collectionSchedule: Delegate;
  region: Delegate;
  state: Delegate;
  municipalInstitution: Delegate;
  territorialSource: Delegate;
  court: Delegate;
  judicialDistrict: Delegate;
  districtMunicipality: Delegate;
  judicialUnit: Delegate;
  coverageRecord: Delegate;
  discoveryJob: Delegate;
  territorialEvent: Delegate;
  mappingRun: Delegate;
  mappingStep: Delegate;
}

export const tdb = prisma as unknown as TerritorialDb;
