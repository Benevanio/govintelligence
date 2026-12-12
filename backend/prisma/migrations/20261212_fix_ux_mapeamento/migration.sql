-- Mapeamento completo do município (botão único, progresso por etapa).
CREATE TABLE "mapping_runs" (
    "id" TEXT NOT NULL,
    "municipalityId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedById" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mapping_runs_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "mapping_steps" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "detail" TEXT,
    "result" JSONB,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mapping_steps_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "mapping_runs_municipalityId_createdAt_idx" ON "mapping_runs"("municipalityId", "createdAt");
CREATE INDEX "mapping_runs_status_createdAt_idx" ON "mapping_runs"("status", "createdAt");
CREATE UNIQUE INDEX "mapping_steps_runId_key_key" ON "mapping_steps"("runId", "key");
CREATE INDEX "mapping_steps_runId_position_idx" ON "mapping_steps"("runId", "position");
ALTER TABLE "mapping_runs" ADD CONSTRAINT "mapping_runs_municipalityId_fkey"
    FOREIGN KEY ("municipalityId") REFERENCES "municipalities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mapping_steps" ADD CONSTRAINT "mapping_steps_runId_fkey"
    FOREIGN KEY ("runId") REFERENCES "mapping_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
