-- CreateEnum (Additive-Only for Dynamic Co-Teacher Presets & Audio Listening)
DO $$ BEGIN
  CREATE TYPE "CoTeacherInputMode" AS ENUM ('PHOTO_STIMULUS', 'TEXT_AND_BULLETS', 'OPEN_STUDY', 'AUDIO_LISTENING');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- CreateTable: CoTeacherPreset
CREATE TABLE IF NOT EXISTS "CoTeacherPreset" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT 'Oxford AQA IGCSE ESL',
    "skill" "ExerciseSkill",
    "label" TEXT NOT NULL,
    "description" TEXT,
    "marks" INTEGER,
    "wordsRange" TEXT,
    "inputMode" "CoTeacherInputMode" NOT NULL DEFAULT 'TEXT_AND_BULLETS',
    "forbidDescribingImage" BOOLEAN NOT NULL DEFAULT false,
    "enableHandwritingOcr" BOOLEAN NOT NULL DEFAULT true,
    "defaultRubric" TEXT,
    "defaultIntroLine" TEXT,
    "defaultWordTarget" TEXT,
    "defaultBullets" JSONB,
    "systemPromptOverride" TEXT,
    "openingPromptOverride" TEXT,
    "closingPromptOverride" TEXT,
    "ocrPromptOverride" TEXT,
    "providerOverride" TEXT,
    "modelOverride" TEXT,
    "ocrProviderOverride" TEXT,
    "ocrModelOverride" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherPreset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPreset_slug_key" ON "CoTeacherPreset"("slug");
CREATE INDEX IF NOT EXISTS "CoTeacherPreset_isActive_sortOrder_idx" ON "CoTeacherPreset"("isActive", "sortOrder");
CREATE INDEX IF NOT EXISTS "CoTeacherPreset_skill_idx" ON "CoTeacherPreset"("skill");

-- AlterTable: CoTeacherConfig (Additive columns)
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "audioTranscriptionPrompt" TEXT;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "ocrProviderOverride" TEXT;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "ocrModelOverride" TEXT;

-- AlterTable: CoTeacherTask (Additive columns)
ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "presetId" TEXT;
ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "presetSlug" TEXT;
ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "stimulusAudioBytes" BYTEA;
ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "stimulusAudioMime" TEXT;
ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "stimulusAudioFileName" TEXT;
ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "audioTranscript" TEXT;

CREATE INDEX IF NOT EXISTS "CoTeacherTask_presetId_idx" ON "CoTeacherTask"("presetId");

DO $$ BEGIN
  ALTER TABLE "CoTeacherTask" ADD CONSTRAINT "CoTeacherTask_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "CoTeacherPreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
