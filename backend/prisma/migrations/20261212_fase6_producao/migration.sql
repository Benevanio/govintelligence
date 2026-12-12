-- Fase 6 (Produção): índices das consultas quentes (listagens filtradas
-- por município + ordenação por data, dashboard, worker de coleta, logs).
-- Migration manual, NÃO executada neste sandbox; aplicar com
-- `prisma migrate deploy` na subida (entrypoint já faz isso).

CREATE INDEX IF NOT EXISTS "municipalities_enabled_state_city_idx" ON "municipalities"("enabled", "state", "city");
CREATE INDEX IF NOT EXISTS "sources_municipalityId_createdAt_idx" ON "sources"("municipalityId", "createdAt");
CREATE INDEX IF NOT EXISTS "procurements_municipalityId_publicationDate_idx" ON "procurements"("municipalityId", "publicationDate");
CREATE INDEX IF NOT EXISTS "procurements_municipalityId_status_idx" ON "procurements"("municipalityId", "status");
CREATE INDEX IF NOT EXISTS "procurements_municipalityId_year_month_idx" ON "procurements"("municipalityId", "year", "month");
CREATE INDEX IF NOT EXISTS "procurements_collectionMethod_publicationDate_idx" ON "procurements"("collectionMethod", "publicationDate");
CREATE INDEX IF NOT EXISTS "suppliers_name_idx" ON "suppliers"("name");
CREATE INDEX IF NOT EXISTS "procurement_suppliers_supplierId_idx" ON "procurement_suppliers"("supplierId");
CREATE INDEX IF NOT EXISTS "contracts_municipalityId_startDate_idx" ON "contracts"("municipalityId", "startDate");
CREATE INDEX IF NOT EXISTS "contracts_municipalityId_status_idx" ON "contracts"("municipalityId", "status");
CREATE INDEX IF NOT EXISTS "contracts_supplierId_startDate_idx" ON "contracts"("supplierId", "startDate");
CREATE INDEX IF NOT EXISTS "contracts_procurementId_idx" ON "contracts"("procurementId");
CREATE INDEX IF NOT EXISTS "contracts_collectionMethod_startDate_idx" ON "contracts"("collectionMethod", "startDate");
CREATE INDEX IF NOT EXISTS "contract_amendments_contractId_date_idx" ON "contract_amendments"("contractId", "date");
CREATE INDEX IF NOT EXISTS "payments_municipalityId_paymentDate_idx" ON "payments"("municipalityId", "paymentDate");
CREATE INDEX IF NOT EXISTS "payments_supplierId_paymentDate_idx" ON "payments"("supplierId", "paymentDate");
CREATE INDEX IF NOT EXISTS "payments_contractId_paymentDate_idx" ON "payments"("contractId", "paymentDate");
CREATE INDEX IF NOT EXISTS "expenses_municipalityId_date_idx" ON "expenses"("municipalityId", "date");
CREATE INDEX IF NOT EXISTS "data_imports_municipalityId_importedAt_idx" ON "data_imports"("municipalityId", "importedAt");
CREATE INDEX IF NOT EXISTS "analysis_findings_municipalityId_dismissed_createdAt_idx" ON "analysis_findings"("municipalityId", "dismissed", "createdAt");
CREATE INDEX IF NOT EXISTS "analysis_findings_municipalityId_severity_idx" ON "analysis_findings"("municipalityId", "severity");
CREATE INDEX IF NOT EXISTS "collections_status_createdAt_idx" ON "collections"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "collections_municipalityId_createdAt_idx" ON "collections"("municipalityId", "createdAt");
CREATE INDEX IF NOT EXISTS "collection_logs_collectionId_createdAt_idx" ON "collection_logs"("collectionId", "createdAt");
CREATE INDEX IF NOT EXISTS "system_logs_level_createdAt_idx" ON "system_logs"("level", "createdAt");
CREATE INDEX IF NOT EXISTS "system_logs_action_createdAt_idx" ON "system_logs"("action", "createdAt");
CREATE INDEX IF NOT EXISTS "api_incidents_status_openedAt_idx" ON "api_incidents"("status", "openedAt");
CREATE INDEX IF NOT EXISTS "alerts_municipalityId_status_createdAt_idx" ON "alerts"("municipalityId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "change_events_detectedAt_idx" ON "change_events"("detectedAt");
CREATE INDEX IF NOT EXISTS "discovered_documents_discoveredAt_idx" ON "discovered_documents"("discoveredAt");
CREATE INDEX IF NOT EXISTS "entity_links_createdAt_idx" ON "entity_links"("createdAt");
