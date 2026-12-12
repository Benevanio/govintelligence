-- Servidores públicos, folha de pagamento e órgãos/unidades gestoras.
-- Migration escrita manualmente a partir do schema.prisma (sem rodar contra
-- banco real nesta alteração). Convenções iguais às da migration inicial:
-- ids TEXT (uuid gerado pela aplicação), TIMESTAMP(3), JSONB, DECIMAL(15,2).

-- Proveniência: quando o registro foi coletado da fonte.
ALTER TABLE "procurements" ADD COLUMN IF NOT EXISTS "collectedAt" TIMESTAMP(3);
ALTER TABLE "contracts" ADD COLUMN IF NOT EXISTS "collectedAt" TIMESTAMP(3);
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "collectedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE IF NOT EXISTS "organ_units" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cnpj" TEXT,
    "type" TEXT,
    "externalId" TEXT,
    "sourceUrl" TEXT,
    "rawData" JSONB,
    "collectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "organ_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "public_servants" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "organUnitId" TEXT,
    "name" TEXT NOT NULL,
    "documentMasked" TEXT,
    "registration" TEXT,
    "role" TEXT,
    "organ" TEXT,
    "employmentType" TEXT,
    "admissionDate" TIMESTAMP(3),
    "status" TEXT,
    "externalId" TEXT,
    "sourceUrl" TEXT,
    "rawData" JSONB,
    "collectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "public_servants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "payroll_entries" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "publicServantId" TEXT,
    "organUnitId" TEXT,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "role" TEXT,
    "organ" TEXT,
    "employmentType" TEXT,
    "grossAmount" DECIMAL(15,2),
    "deductionsAmount" DECIMAL(15,2),
    "netAmount" DECIMAL(15,2),
    "externalId" TEXT,
    "sourceUrl" TEXT,
    "rawData" JSONB,
    "collectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "payroll_entries_pkey" PRIMARY KEY ("id")
);

-- Deduplicação por fonte: (município, externalId prefixado pela fonte).
CREATE UNIQUE INDEX IF NOT EXISTS "organ_units_municipalityId_externalId_key" ON "organ_units"("municipalityId", "externalId");
CREATE UNIQUE INDEX IF NOT EXISTS "organ_units_municipalityId_cnpj_key" ON "organ_units"("municipalityId", "cnpj");
CREATE UNIQUE INDEX IF NOT EXISTS "public_servants_municipalityId_externalId_key" ON "public_servants"("municipalityId", "externalId");
CREATE UNIQUE INDEX IF NOT EXISTS "payroll_entries_municipalityId_externalId_key" ON "payroll_entries"("municipalityId", "externalId");

-- Índices de consulta do dashboard.
CREATE INDEX IF NOT EXISTS "organ_units_municipalityId_name_idx" ON "organ_units"("municipalityId", "name");
CREATE INDEX IF NOT EXISTS "public_servants_municipalityId_name_idx" ON "public_servants"("municipalityId", "name");
CREATE INDEX IF NOT EXISTS "public_servants_municipalityId_registration_idx" ON "public_servants"("municipalityId", "registration");
CREATE INDEX IF NOT EXISTS "payroll_entries_municipalityId_year_month_idx" ON "payroll_entries"("municipalityId", "year", "month");
CREATE INDEX IF NOT EXISTS "payroll_entries_publicServantId_year_month_idx" ON "payroll_entries"("publicServantId", "year", "month");

-- Foreign keys
ALTER TABLE "organ_units" ADD CONSTRAINT "organ_units_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public_servants" ADD CONSTRAINT "public_servants_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public_servants" ADD CONSTRAINT "public_servants_organUnitId_fkey" FOREIGN KEY ("organUnitId") REFERENCES "organ_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_publicServantId_fkey" FOREIGN KEY ("publicServantId") REFERENCES "public_servants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payroll_entries" ADD CONSTRAINT "payroll_entries_organUnitId_fkey" FOREIGN KEY ("organUnitId") REFERENCES "organ_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;
