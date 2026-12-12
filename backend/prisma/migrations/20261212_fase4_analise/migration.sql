-- Fase 4 (Análise): AiAnalysis, Report e entidade/município em Alert.
ALTER TABLE "alerts" ADD COLUMN "entityType" TEXT;
ALTER TABLE "alerts" ADD COLUMN "entityId" TEXT;
ALTER TABLE "alerts" ADD COLUMN "municipalityId" TEXT;
CREATE INDEX "alerts_entityType_entityId_status_idx" ON "alerts"("entityType", "entityId", "status");

CREATE TABLE "ai_analyses" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "municipalityId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "question" TEXT,
    "inputSummary" JSONB,
    "output" JSONB NOT NULL,
    "citations" JSONB NOT NULL,
    "droppedClaims" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_analyses_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_analyses_municipalityId_createdAt_idx" ON "ai_analyses"("municipalityId", "createdAt");
CREATE INDEX "ai_analyses_kind_createdAt_idx" ON "ai_analyses"("kind", "createdAt");
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "reports" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "municipalityId" TEXT,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL,
    "markdown" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "generatedBy" TEXT NOT NULL DEFAULT 'manual',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reports_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "reports_kind_periodEnd_idx" ON "reports"("kind", "periodEnd");
CREATE INDEX "reports_municipalityId_createdAt_idx" ON "reports"("municipalityId", "createdAt");
ALTER TABLE "reports" ADD CONSTRAINT "reports_municipalityId_fkey" FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
