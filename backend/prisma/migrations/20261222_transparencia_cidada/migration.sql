-- Specs 001 (integridade) e 002 (experiência cidadã).
-- Escrita à mão: `prisma migrate diff` tentaria remover as colunas
-- search_vector da busca textual, que não existem no schema.prisma.

DROP INDEX IF EXISTS "fiscal_entries_reportId_annex_accountCode_column_key";
CREATE UNIQUE INDEX "fiscal_entries_natural_key" ON "fiscal_entries"("reportId", "annex", "accountCode", "column", "account", "label");

ALTER TABLE "contracts" ADD COLUMN "isRevenue" BOOLEAN NOT NULL DEFAULT false;
UPDATE "contracts" SET "isRevenue" = true WHERE "rawData"->>'receita' = 'true';
UPDATE "contracts"
   SET "status" = CASE WHEN "endDate" IS NULL THEN NULL WHEN "endDate" < now() THEN 'expired' ELSE 'active' END
 WHERE "externalId" LIKE 'PNCP:%' AND "status" = "rawData"->'categoriaProcesso'->>'nome';
UPDATE "contracts" SET "collectionMethod" = 'api_pncp' WHERE "externalId" LIKE 'PNCP:%' AND "collectionMethod" IS NULL;
UPDATE "procurements" SET "collectionMethod" = 'api_pncp' WHERE "externalId" LIKE 'PNCP:%' AND "collectionMethod" IS NULL;

-- Compras de outras esferas atribuídas ao município pelo filtro de local da
-- unidade compradora. Ficam em quarentena, sem perda do registro.
CREATE TABLE "procurements_quarantine" AS
SELECT p."id", p."municipalityId", p."externalId", p."organ", p."object", p."awardedValue",
       p."rawData", now() AS "quarantinedAt", 'esfera_nao_municipal'::text AS "reason"
  FROM "procurements" p JOIN "municipalities" m ON m."id" = p."municipalityId"
 WHERE p."rawData"->'orgaoEntidade'->>'esferaId' IS NOT NULL
   AND p."rawData"->'orgaoEntidade'->>'esferaId' <> 'M'
   AND NOT (m."state" = 'DF' AND p."rawData"->'orgaoEntidade'->>'esferaId' = 'D');
DELETE FROM "procurements" WHERE "id" IN (SELECT "id" FROM "procurements_quarantine");

CREATE TABLE "elected_officials" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ballotName" TEXT,
    "office" TEXT NOT NULL,
    "party" TEXT,
    "electionYear" INTEGER NOT NULL,
    "electionDate" TIMESTAMP(3),
    "electionType" TEXT,
    "result" TEXT NOT NULL,
    "termStartYear" INTEGER NOT NULL,
    "termEndYear" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "collectedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "elected_officials_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "elected_officials_source_externalId_key" ON "elected_officials"("source", "externalId");
CREATE INDEX "elected_officials_municipalityId_electionYear_office_idx" ON "elected_officials"("municipalityId", "electionYear", "office");
ALTER TABLE "elected_officials" ADD CONSTRAINT "elected_officials_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "public_asset_records" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "procurementId" TEXT,
    "contractId" TEXT,
    "nature" TEXT NOT NULL,
    "assetType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(15,3),
    "unit" TEXT,
    "unitValue" DECIMAL(18,2),
    "totalValue" DECIMAL(18,2),
    "valueKind" TEXT,
    "isPriceRegistration" BOOLEAN NOT NULL DEFAULT false,
    "supplierName" TEXT,
    "organ" TEXT,
    "recordDate" TIMESTAMP(3),
    "matchedTerm" TEXT,
    "externalId" TEXT NOT NULL,
    "sourceUrl" TEXT,
    "collectedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "public_asset_records_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "public_asset_records_municipalityId_externalId_key" ON "public_asset_records"("municipalityId", "externalId");
CREATE INDEX "public_asset_records_municipalityId_nature_recordDate_idx" ON "public_asset_records"("municipalityId", "nature", "recordDate");
CREATE INDEX "public_asset_records_municipalityId_assetType_idx" ON "public_asset_records"("municipalityId", "assetType");
ALTER TABLE "public_asset_records" ADD CONSTRAINT "public_asset_records_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public_asset_records" ADD CONSTRAINT "public_asset_records_procurementId_fkey" FOREIGN KEY ("procurementId") REFERENCES "procurements"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "public_asset_records" ADD CONSTRAINT "public_asset_records_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
