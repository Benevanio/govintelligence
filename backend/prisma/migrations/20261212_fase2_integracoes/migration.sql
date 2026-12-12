-- GovIntelligence Fase 2: integrações SICONFI/IBGE, agendamento, ChangeEvent.
ALTER TABLE "municipalities" ADD COLUMN "population" INTEGER;
ALTER TABLE "municipalities" ADD COLUMN "populationYear" INTEGER;
ALTER TABLE "municipalities" ADD COLUMN "populationSource" TEXT;

CREATE TABLE "fiscal_reports" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "period" INTEGER,
    "power" TEXT,
    "sourceUrl" TEXT,
    "rawData" JSONB,
    "collectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fiscal_reports_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fiscal_reports_municipalityId_type_year_period_power_key" ON "fiscal_reports"("municipalityId", "type", "year", "period", "power");
CREATE INDEX "fiscal_reports_municipalityId_type_year_idx" ON "fiscal_reports"("municipalityId", "type", "year");
ALTER TABLE "fiscal_reports" ADD CONSTRAINT "fiscal_reports_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "fiscal_entries" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "annex" TEXT,
    "accountCode" TEXT,
    "account" TEXT,
    "column" TEXT,
    "label" TEXT,
    "value" DECIMAL(18,2),
    "rawData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fiscal_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "fiscal_entries_reportId_annex_accountCode_column_key" ON "fiscal_entries"("reportId", "annex", "accountCode", "column");
CREATE INDEX "fiscal_entries_reportId_accountCode_idx" ON "fiscal_entries"("reportId", "accountCode");
ALTER TABLE "fiscal_entries" ADD CONSTRAINT "fiscal_entries_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "fiscal_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "collection_schedules" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "municipalityId" TEXT,
    "apiCatalogEntryId" TEXT,
    "intervalMinutes" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "params" JSONB,
    "lastRunAt" TIMESTAMP(3),
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastStatus" TEXT,
    "lastError" TEXT,
    "claimToken" TEXT,
    "claimedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "collection_schedules_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "collection_schedules_enabled_nextRunAt_idx" ON "collection_schedules"("enabled", "nextRunAt");
ALTER TABLE "collection_schedules" ADD CONSTRAINT "collection_schedules_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "collection_schedules" ADD CONSTRAINT "collection_schedules_apiCatalogEntryId_fkey" FOREIGN KEY ("apiCatalogEntryId") REFERENCES "api_catalog_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "change_events" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "externalId" TEXT,
    "field" TEXT NOT NULL,
    "oldValue" JSONB,
    "newValue" JSONB,
    "source" TEXT,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "change_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "change_events_municipalityId_detectedAt_idx" ON "change_events"("municipalityId", "detectedAt");
CREATE INDEX "change_events_entityType_entityId_idx" ON "change_events"("entityType", "entityId");
ALTER TABLE "change_events" ADD CONSTRAINT "change_events_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
