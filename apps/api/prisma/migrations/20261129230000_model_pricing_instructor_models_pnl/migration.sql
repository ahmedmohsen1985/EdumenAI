-- AlterTable User
ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "preferredEvalModel" TEXT,
  ADD COLUMN IF NOT EXISTS "preferredVisionModel" TEXT;

-- AlterTable PlatformBillingConfig
ALTER TABLE "PlatformBillingConfig"
  ADD COLUMN IF NOT EXISTS "creditUsdValue" DOUBLE PRECISION NOT NULL DEFAULT 0.002,
  ADD COLUMN IF NOT EXISTS "markupPercent" DOUBLE PRECISION NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS "instructorModelMode" TEXT NOT NULL DEFAULT 'OPEN_CATALOG',
  ADD COLUMN IF NOT EXISTS "instructorMaxPricePerMillion" DOUBLE PRECISION;

-- CreateTable ModelPricingOverride
CREATE TABLE IF NOT EXISTS "ModelPricingOverride" (
  "id" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "displayName" TEXT,
  "inputPricePerMillion" DOUBLE PRECISION NOT NULL,
  "outputPricePerMillion" DOUBLE PRECISION NOT NULL,
  "allowedForInstructors" BOOLEAN NOT NULL DEFAULT true,
  "isBlocked" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ModelPricingOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ModelPricingOverride_provider_model_key"
  ON "ModelPricingOverride"("provider", "model");

CREATE INDEX IF NOT EXISTS "ModelPricingOverride_allowedForInstructors_isBlocked_idx"
  ON "ModelPricingOverride"("allowedForInstructors", "isBlocked");

-- AlterTable CreditTransaction
ALTER TABLE "CreditTransaction"
  ADD COLUMN IF NOT EXISTS "provider" TEXT,
  ADD COLUMN IF NOT EXISTS "model" TEXT,
  ADD COLUMN IF NOT EXISTS "promptTokens" INTEGER,
  ADD COLUMN IF NOT EXISTS "completionTokens" INTEGER,
  ADD COLUMN IF NOT EXISTS "estimatedCostUsd" DOUBLE PRECISION;

-- AlterTable EvaluationReport
ALTER TABLE "EvaluationReport"
  ADD COLUMN IF NOT EXISTS "estimatedCostUsd" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "creditsCharged" INTEGER;
