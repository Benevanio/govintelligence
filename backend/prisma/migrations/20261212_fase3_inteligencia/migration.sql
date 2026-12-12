-- Fase 3 — Inteligência: OSINT, documentos, correlação, sanções e busca
-- full-text no PostgreSQL (tsvector/GIN). OpenSearch fica para quando o
-- volume justificar o custo operacional (ver docs/ARQUITETURA-DADOS.md).

CREATE TABLE "osint_queries" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "template" TEXT NOT NULL,
  "institution" TEXT,
  "category" TEXT NOT NULL DEFAULT 'geral',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "intervalMinutes" INTEGER,
  "lastRunAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "osint_queries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "osint_queries_name_key" ON "osint_queries"("name");
CREATE INDEX "osint_queries_enabled_category_idx" ON "osint_queries"("enabled", "category");

CREATE TABLE "discovered_documents" (
  "id" TEXT NOT NULL,
  "osintQueryId" TEXT,
  "municipalityId" TEXT,
  "url" TEXT NOT NULL,
  "urlHash" TEXT NOT NULL,
  "title" TEXT,
  "snippet" TEXT,
  "provider" TEXT NOT NULL,
  "validationStatus" TEXT NOT NULL DEFAULT 'discovered',
  "contentHash" TEXT,
  "metadata" JSONB,
  "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastFetchedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "discovered_documents_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "discovered_documents_urlHash_key" ON "discovered_documents"("urlHash");
CREATE INDEX "discovered_documents_validationStatus_discoveredAt_idx" ON "discovered_documents"("validationStatus", "discoveredAt");
CREATE INDEX "discovered_documents_municipalityId_idx" ON "discovered_documents"("municipalityId");
ALTER TABLE "discovered_documents" ADD CONSTRAINT "discovered_documents_osintQueryId_fkey"
  FOREIGN KEY ("osintQueryId") REFERENCES "osint_queries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "document_versions" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "contentHash" TEXT NOT NULL,
  "contentType" TEXT,
  "byteSize" INTEGER,
  "extractedText" TEXT,
  "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sourceUrl" TEXT NOT NULL,
  CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "document_versions_documentId_version_key" ON "document_versions"("documentId", "version");
CREATE UNIQUE INDEX "document_versions_documentId_contentHash_key" ON "document_versions"("documentId", "contentHash");
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_documentId_fkey"
  FOREIGN KEY ("documentId") REFERENCES "discovered_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "entity_links" (
  "id" TEXT NOT NULL,
  "fromType" TEXT NOT NULL,
  "fromId" TEXT NOT NULL,
  "toType" TEXT NOT NULL,
  "toId" TEXT NOT NULL,
  "relation" TEXT NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL,
  "method" TEXT NOT NULL,
  "evidence" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "entity_links_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "entity_links_fromType_fromId_toType_toId_relation_key"
  ON "entity_links"("fromType", "fromId", "toType", "toId", "relation");
CREATE INDEX "entity_links_fromType_fromId_idx" ON "entity_links"("fromType", "fromId");
CREATE INDEX "entity_links_toType_toId_idx" ON "entity_links"("toType", "toId");

CREATE TABLE "supplier_sanctions" (
  "id" TEXT NOT NULL,
  "registry" TEXT NOT NULL,
  "document" TEXT NOT NULL,
  "name" TEXT,
  "sanctionType" TEXT,
  "organ" TEXT,
  "startDate" TIMESTAMP(3),
  "endDate" TIMESTAMP(3),
  "sourceUrl" TEXT,
  "externalId" TEXT,
  "rawData" JSONB,
  "collectedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "supplier_sanctions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "supplier_sanctions_registry_externalId_key" ON "supplier_sanctions"("registry", "externalId");
CREATE INDEX "supplier_sanctions_document_idx" ON "supplier_sanctions"("document");

-- Busca textual (português, sem acento via unaccent se disponível não é
-- assumido: usa configuração 'portuguese' padrão do PostgreSQL).
-- Colunas geradas mantêm o índice sempre em dia sem worker de indexação.
ALTER TABLE "procurements" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (to_tsvector('portuguese',
    coalesce("object",'') || ' ' || coalesce("organ",'') || ' ' ||
    coalesce("processNumber",'') || ' ' || coalesce("modality",'') || ' ' ||
    coalesce("status",''))) STORED;
CREATE INDEX "procurements_search_vector_idx" ON "procurements" USING GIN ("search_vector");

ALTER TABLE "contracts" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (to_tsvector('portuguese',
    coalesce("object",'') || ' ' || coalesce("organ",'') || ' ' ||
    coalesce("contractNumber",'') || ' ' || coalesce("status",''))) STORED;
CREATE INDEX "contracts_search_vector_idx" ON "contracts" USING GIN ("search_vector");

ALTER TABLE "suppliers" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (to_tsvector('portuguese',
    coalesce("name",'') || ' ' || coalesce("document",'') || ' ' ||
    coalesce("city",'') || ' ' || coalesce("state",''))) STORED;
CREATE INDEX "suppliers_search_vector_idx" ON "suppliers" USING GIN ("search_vector");

ALTER TABLE "analysis_findings" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (to_tsvector('portuguese',
    coalesce("title",'') || ' ' || coalesce("description",'') || ' ' ||
    coalesce("type",''))) STORED;
CREATE INDEX "analysis_findings_search_vector_idx" ON "analysis_findings" USING GIN ("search_vector");

ALTER TABLE "discovered_documents" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (to_tsvector('portuguese',
    coalesce("title",'') || ' ' || coalesce("snippet",'') || ' ' ||
    coalesce("url",''))) STORED;
CREATE INDEX "discovered_documents_search_vector_idx" ON "discovered_documents" USING GIN ("search_vector");
