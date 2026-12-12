-- Seção 20 — Fase Final territorial (migration escrita manualmente;
-- prisma generate/migrate deploy rodam no Docker do mantenedor, a rede do
-- ambiente de implementação bloqueia o CDN do Prisma).

CREATE TABLE "regions" (
    "id" TEXT NOT NULL,
    "ibgeId" INTEGER NOT NULL,
    "sigla" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "regions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "regions_ibgeId_key" ON "regions"("ibgeId");
CREATE UNIQUE INDEX "regions_sigla_key" ON "regions"("sigla");

CREATE TABLE "states" (
    "id" TEXT NOT NULL,
    "ibgeId" INTEGER NOT NULL,
    "uf" VARCHAR(2) NOT NULL,
    "name" TEXT NOT NULL,
    "regionId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "states_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "states_ibgeId_key" ON "states"("ibgeId");
CREATE UNIQUE INDEX "states_uf_key" ON "states"("uf");
CREATE INDEX "states_regionId_idx" ON "states"("regionId");
ALTER TABLE "states" ADD CONSTRAINT "states_regionId_fkey"
    FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "municipalities"
    ADD COLUMN "stateId" TEXT,
    ADD COLUMN "regionId" TEXT,
    ADD COLUMN "immediateRegionCode" TEXT,
    ADD COLUMN "immediateRegionName" TEXT,
    ADD COLUMN "intermediateRegionCode" TEXT,
    ADD COLUMN "intermediateRegionName" TEXT,
    ADD COLUMN "microregionName" TEXT,
    ADD COLUMN "mesoregionName" TEXT,
    ADD COLUMN "territorialStatus" TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN "territorialSource" TEXT,
    ADD COLUMN "territorialSyncedAt" TIMESTAMP(3);
ALTER TABLE "municipalities" ADD CONSTRAINT "municipalities_stateId_fkey"
    FOREIGN KEY ("stateId") REFERENCES "states"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "municipalities" ADD CONSTRAINT "municipalities_regionId_fkey"
    FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "municipalities_stateId_idx" ON "municipalities"("stateId");
CREATE INDEX "municipalities_regionId_idx" ON "municipalities"("regionId");
CREATE INDEX "municipalities_territorialStatus_idx" ON "municipalities"("territorialStatus");

CREATE TABLE "municipal_institutions" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "officialUrl" TEXT,
    "sourceUrl" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unverified',
    "evidence" TEXT,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "municipal_institutions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "municipal_institutions_municipalityId_branch_kind_idx"
    ON "municipal_institutions"("municipalityId", "branch", "kind");
CREATE INDEX "municipal_institutions_verificationStatus_idx"
    ON "municipal_institutions"("verificationStatus");
ALTER TABLE "municipal_institutions" ADD CONSTRAINT "municipal_institutions_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "territorial_sources" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "institutionId" TEXT,
    "kind" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending_validation',
    "discoveryMethod" TEXT NOT NULL,
    "evidence" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "lastCollectedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "territorial_sources_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "territorial_sources_municipalityId_kind_url_key"
    ON "territorial_sources"("municipalityId", "kind", "url");
CREATE INDEX "territorial_sources_status_idx" ON "territorial_sources"("status");
CREATE INDEX "territorial_sources_domain_idx" ON "territorial_sources"("domain");
ALTER TABLE "territorial_sources" ADD CONSTRAINT "territorial_sources_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "territorial_sources" ADD CONSTRAINT "territorial_sources_institutionId_fkey"
    FOREIGN KEY ("institutionId") REFERENCES "municipal_institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "courts" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "acronym" TEXT,
    "uf" VARCHAR(2),
    "sphere" TEXT NOT NULL DEFAULT 'estadual',
    "officialUrl" TEXT,
    "sourceUrl" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unverified',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "courts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "courts_name_uf_key" ON "courts"("name", "uf");

CREATE TABLE "judicial_districts" (
    "id" TEXT NOT NULL,
    "courtId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "uf" VARCHAR(2) NOT NULL,
    "entrancia" TEXT,
    "externalCode" TEXT,
    "officialUrl" TEXT,
    "sourceUrl" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unverified',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "judicial_districts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "judicial_districts_courtId_name_uf_key"
    ON "judicial_districts"("courtId", "name", "uf");
CREATE INDEX "judicial_districts_uf_idx" ON "judicial_districts"("uf");
ALTER TABLE "judicial_districts" ADD CONSTRAINT "judicial_districts_courtId_fkey"
    FOREIGN KEY ("courtId") REFERENCES "courts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "district_municipalities" (
    "id" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "district_municipalities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "district_municipalities_districtId_municipalityId_key"
    ON "district_municipalities"("districtId", "municipalityId");
CREATE INDEX "district_municipalities_municipalityId_idx"
    ON "district_municipalities"("municipalityId");
ALTER TABLE "district_municipalities" ADD CONSTRAINT "district_municipalities_districtId_fkey"
    FOREIGN KEY ("districtId") REFERENCES "judicial_districts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "district_municipalities" ADD CONSTRAINT "district_municipalities_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "judicial_units" (
    "id" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "officialUrl" TEXT,
    "sourceUrl" TEXT NOT NULL,
    "verificationStatus" TEXT NOT NULL DEFAULT 'unverified',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "judicial_units_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "judicial_units_districtId_kind_idx" ON "judicial_units"("districtId", "kind");
ALTER TABLE "judicial_units" ADD CONSTRAINT "judicial_units_districtId_fkey"
    FOREIGN KEY ("districtId") REFERENCES "judicial_districts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "coverage_records" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'not_mapped',
    "prefeituraIdentified" BOOLEAN NOT NULL DEFAULT false,
    "camaraIdentified" BOOLEAN NOT NULL DEFAULT false,
    "transparencyIdentified" BOOLEAN NOT NULL DEFAULT false,
    "diarioIdentified" BOOLEAN NOT NULL DEFAULT false,
    "procurementsIdentified" BOOLEAN NOT NULL DEFAULT false,
    "contractsIdentified" BOOLEAN NOT NULL DEFAULT false,
    "apisIdentified" BOOLEAN NOT NULL DEFAULT false,
    "courtIdentified" BOOLEAN NOT NULL DEFAULT false,
    "districtIdentified" BOOLEAN NOT NULL DEFAULT false,
    "sourcesAvailable" INTEGER NOT NULL DEFAULT 0,
    "sourcesIntegrated" INTEGER NOT NULL DEFAULT 0,
    "sourcesWorking" INTEGER NOT NULL DEFAULT 0,
    "coveragePercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "pending" JSONB NOT NULL DEFAULT '[]',
    "lastCollectionAt" TIMESTAMP(3),
    "lastVerificationAt" TIMESTAMP(3),
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "coverage_records_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "coverage_records_municipalityId_key" ON "coverage_records"("municipalityId");
CREATE INDEX "coverage_records_status_idx" ON "coverage_records"("status");
ALTER TABLE "coverage_records" ADD CONSTRAINT "coverage_records_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "discovery_jobs" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "checkpoint" JSONB NOT NULL DEFAULT '{}',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimToken" TEXT,
    "claimedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "discovery_jobs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "discovery_jobs_status_nextAttemptAt_idx" ON "discovery_jobs"("status", "nextAttemptAt");
CREATE INDEX "discovery_jobs_municipalityId_status_idx" ON "discovery_jobs"("municipalityId", "status");
ALTER TABLE "discovery_jobs" ADD CONSTRAINT "discovery_jobs_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "territorial_events" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT,
    "institutionId" TEXT,
    "sourceId" TEXT,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "evidenceUrl" TEXT,
    "method" TEXT NOT NULL,
    "metadata" JSONB,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "territorial_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "territorial_events_municipalityId_detectedAt_idx"
    ON "territorial_events"("municipalityId", "detectedAt");
CREATE INDEX "territorial_events_type_detectedAt_idx" ON "territorial_events"("type", "detectedAt");
ALTER TABLE "territorial_events" ADD CONSTRAINT "territorial_events_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "territorial_events" ADD CONSTRAINT "territorial_events_institutionId_fkey"
    FOREIGN KEY ("institutionId") REFERENCES "municipal_institutions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "territorial_events" ADD CONSTRAINT "territorial_events_sourceId_fkey"
    FOREIGN KEY ("sourceId") REFERENCES "territorial_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
