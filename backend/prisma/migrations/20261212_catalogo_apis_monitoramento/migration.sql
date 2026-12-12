-- GovIntelligence Fase 1: catálogo de APIs, monitoramento, incidentes e alertas.
-- Migration manual coerente com schema.prisma; não executada contra banco real
-- nesta alteração.

-- Proveniência padronizada nas entidades coletadas.
ALTER TABLE "procurements" ADD COLUMN IF NOT EXISTS "contentHash" TEXT;
ALTER TABLE "procurements" ADD COLUMN IF NOT EXISTS "collectionMethod" TEXT;
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "contentHash" TEXT;
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "collectionMethod" TEXT;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "contentHash" TEXT;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "collectionMethod" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "institutions" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "acronym" TEXT,
    "sphere" TEXT,
    "officialUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "institutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "api_catalog_entries" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "institutionId" TEXT NOT NULL,
    "description" TEXT,
    "officialUrl" TEXT NOT NULL,
    "documentationUrl" TEXT,
    "healthCheckUrl" TEXT,
    "authType" TEXT NOT NULL DEFAULT 'none',
    "methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "format" TEXT,
    "rateLimit" TEXT,
    "updateFrequency" TEXT,
    "version" TEXT,
    "license" TEXT,
    "classification" TEXT,
    "status" TEXT NOT NULL DEFAULT 'unverified',
    "validatedAt" TIMESTAMP(3),
    "validationEvidence" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "lastStatusCode" INTEGER,
    "lastLatencyMs" INTEGER,
    "lastSchemaHash" TEXT,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "api_catalog_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "api_health_checks" (
    "id" TEXT NOT NULL,
    "apiCatalogEntryId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "statusCode" INTEGER,
    "latencyMs" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "schemaHash" TEXT,
    "contentHash" TEXT,
    "schemaChanged" BOOLEAN NOT NULL DEFAULT false,
    "method" TEXT NOT NULL DEFAULT 'GET',
    CONSTRAINT "api_health_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "api_incidents" (
    "id" TEXT NOT NULL,
    "apiCatalogEntryId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "api_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "alerts" (
    "id" TEXT NOT NULL,
    "apiCatalogEntryId" TEXT,
    "incidentId" TEXT,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'info',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "dedupeKey" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- Source passa a referenciar (opcionalmente) a definição no catálogo.
ALTER TABLE "sources" ADD COLUMN IF NOT EXISTS "apiCatalogEntryId" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "institutions_slug_key" ON "institutions"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "api_catalog_entries_slug_key" ON "api_catalog_entries"("slug");
CREATE UNIQUE INDEX IF NOT EXISTS "alerts_dedupeKey_key" ON "alerts"("dedupeKey");
CREATE INDEX IF NOT EXISTS "api_catalog_entries_status_idx" ON "api_catalog_entries"("status");
CREATE INDEX IF NOT EXISTS "api_catalog_entries_classification_idx" ON "api_catalog_entries"("classification");
CREATE INDEX IF NOT EXISTS "api_health_checks_apiCatalogEntryId_checkedAt_idx" ON "api_health_checks"("apiCatalogEntryId", "checkedAt");
CREATE INDEX IF NOT EXISTS "api_incidents_apiCatalogEntryId_status_idx" ON "api_incidents"("apiCatalogEntryId", "status");
CREATE INDEX IF NOT EXISTS "alerts_status_createdAt_idx" ON "alerts"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "sources_apiCatalogEntryId_idx" ON "sources"("apiCatalogEntryId");

ALTER TABLE "api_catalog_entries" ADD CONSTRAINT "api_catalog_entries_institutionId_fkey" FOREIGN KEY ("institutionId") REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_health_checks" ADD CONSTRAINT "api_health_checks_apiCatalogEntryId_fkey" FOREIGN KEY ("apiCatalogEntryId") REFERENCES "api_catalog_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_incidents" ADD CONSTRAINT "api_incidents_apiCatalogEntryId_fkey" FOREIGN KEY ("apiCatalogEntryId") REFERENCES "api_catalog_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_apiCatalogEntryId_fkey" FOREIGN KEY ("apiCatalogEntryId") REFERENCES "api_catalog_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "api_incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sources" ADD CONSTRAINT "sources_apiCatalogEntryId_fkey" FOREIGN KEY ("apiCatalogEntryId") REFERENCES "api_catalog_entries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
