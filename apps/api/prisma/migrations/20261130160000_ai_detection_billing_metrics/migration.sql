ALTER TABLE "EvaluationReport"
  ADD COLUMN IF NOT EXISTS "aiDetectionPromptTokens" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectionCompletionTokens" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectionCostUsd" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "aiDetectionCreditsCharged" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectionBillingScope" TEXT,
  ADD COLUMN IF NOT EXISTS "aiDetectionBilledUserId" TEXT;
