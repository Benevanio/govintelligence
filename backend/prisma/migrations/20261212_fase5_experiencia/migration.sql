-- Fase 5 (Experiência): coordenadas reais do município para o mapa.
-- Nulas até serem informadas/coletadas com proveniência — nunca estimadas.
ALTER TABLE "municipalities" ADD COLUMN "latitude" DOUBLE PRECISION;
ALTER TABLE "municipalities" ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "municipalities" ADD COLUMN "coordinateSource" TEXT;

-- Seção 19: configurações do site / financiamento comunitário (singleton).
CREATE TABLE "site_settings" (
    "id" TEXT NOT NULL DEFAULT 'site',
    "showSupport" BOOLEAN NOT NULL DEFAULT true,
    "pixKey" TEXT,
    "pixPayload" TEXT,
    "pixQrImageUrl" TEXT,
    "supportUrl" TEXT,
    "monthlyGoal" DECIMAL(12,2),
    "raisedAmount" DECIMAL(12,2),
    "description" TEXT,
    "infrastructure" TEXT,
    "costsDescription" TEXT,
    "repositoryUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "site_settings_pkey" PRIMARY KEY ("id")
);
