import { prisma } from '../../database/prisma';

/**
 * Detecção de mudança em re-coleta. Compara campos relevantes do registro
 * existente com o recém-coletado; cada divergência vira um ChangeEvent
 * (antes/depois/fonte/data). Mudança não é irregularidade — é evidência
 * para análise humana (ver docs/ARQUITETURA-DADOS.md).
 */

export interface FieldChange {
  field: string;
  oldValue: unknown;
  newValue: unknown;
}

function normalize(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  // Decimal do Prisma e números chegam em formatos diferentes.
  if (typeof value === 'object' && 'toNumber' in (value as Record<string, unknown>)) {
    return (value as { toNumber: () => number }).toNumber();
  }
  if (typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

export function diffFields(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
  fields: string[]
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const field of fields) {
    if (!(field in incoming) || incoming[field] === undefined) continue;
    const oldValue = normalize(existing[field]);
    const newValue = normalize(incoming[field]);
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      changes.push({ field, oldValue, newValue });
    }
  }
  return changes;
}

export async function recordChangeEvents(args: {
  municipalityId?: string;
  entityType: string;
  entityId?: string;
  externalId?: string;
  source: string;
  changes: FieldChange[];
}): Promise<number> {
  if (args.changes.length === 0) return 0;
  await prisma.changeEvent.createMany({
    data: args.changes.map((change) => ({
      municipalityId: args.municipalityId,
      entityType: args.entityType,
      entityId: args.entityId,
      externalId: args.externalId,
      field: change.field,
      oldValue: change.oldValue as never,
      newValue: change.newValue as never,
      source: args.source,
    })),
  });
  return args.changes.length;
}
