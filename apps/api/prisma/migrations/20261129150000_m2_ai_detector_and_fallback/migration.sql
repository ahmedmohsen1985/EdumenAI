-- CreateEnum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'AiDetectionStatus') THEN
    CREATE TYPE "AiDetectionStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'SKIPPED');
  END IF;
END $$;

-- AlterTable AITaskRoute
ALTER TABLE "AITaskRoute"
  ADD COLUMN IF NOT EXISTS "fallbackProvider" TEXT,
  ADD COLUMN IF NOT EXISTS "fallbackModel" TEXT,
  ADD COLUMN IF NOT EXISTS "fallbackEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable PlatformIntegrityConfig
CREATE TABLE IF NOT EXISTS "PlatformIntegrityConfig" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL DEFAULT 'default',
  "aiDetectorEnabled" BOOLEAN NOT NULL DEFAULT true,
  "sensitivityThreshold" INTEGER NOT NULL DEFAULT 65,
  "minWordCount" INTEGER NOT NULL DEFAULT 50,
  "includeInInstructorPdf" BOOLEAN NOT NULL DEFAULT true,
  "alertTeacherOnTelegram" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformIntegrityConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PlatformIntegrityConfig_key_key" ON "PlatformIntegrityConfig"("key");

-- AlterTable EvaluationReport
ALTER TABLE "EvaluationReport"
  ADD COLUMN IF NOT EXISTS "aiDetectionStatus" "AiDetectionStatus",
  ADD COLUMN IF NOT EXISTS "aiDetectionScore" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectionFlagged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "aiDetectionThreshold" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectionResult" JSONB,
  ADD COLUMN IF NOT EXISTS "aiDetectionProvider" TEXT,
  ADD COLUMN IF NOT EXISTS "aiDetectionModel" TEXT,
  ADD COLUMN IF NOT EXISTS "aiDetectionTokens" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectionLatencyMs" INTEGER,
  ADD COLUMN IF NOT EXISTS "aiDetectedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "EvaluationReport_aiDetectionFlagged_createdAt_idx"
  ON "EvaluationReport"("aiDetectionFlagged", "createdAt");
