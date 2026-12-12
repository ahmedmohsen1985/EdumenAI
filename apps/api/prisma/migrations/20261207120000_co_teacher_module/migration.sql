-- Consolidated, idempotent Co-Teacher module migration (Writing + Reading/Listening Bank + ExerciseAudioAsset links)

-- AlterEnum NotificationType (must be top-level; PostgreSQL forbids ALTER TYPE ADD VALUE inside DO $$ EXCEPTION subtransactions)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CO_TEACHER_CONDUCT_ALERT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CO_TEACHER_WELLBEING_ALERT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CO_TEACHER_REPORT';

-- CreateEnums
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherExerciseType') THEN
    CREATE TYPE "CoTeacherExerciseType" AS ENUM ('EX1_PHOTO', 'EX2_EMAIL', 'EX3_BLOG', 'EX3_REPORT', 'EX4_ARTICLE');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherSessionStatus') THEN
    CREATE TYPE "CoTeacherSessionStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'TERMINATED_CONDUCT', 'ABANDONED');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherMessageOrigin') THEN
    CREATE TYPE "CoTeacherMessageOrigin" AS ENUM ('TYPED', 'HANDWRITING_SCAN', 'SYSTEM_OPENING', 'SYSTEM_FINISH');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherClassification') THEN
    CREATE TYPE "CoTeacherClassification" AS ENUM ('EXCELLENT', 'AVERAGE', 'NEEDS_SUPPORT');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherInputMode') THEN
    CREATE TYPE "CoTeacherInputMode" AS ENUM ('PHOTO_STIMULUS', 'TEXT_AND_BULLETS', 'OPEN_STUDY', 'AUDIO_LISTENING');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherSessionMode') THEN
    CREATE TYPE "CoTeacherSessionMode" AS ENUM ('WRITING_TASK', 'RL_QUESTION');
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CoTeacherRLQuestionType') THEN
    CREATE TYPE "CoTeacherRLQuestionType" AS ENUM ('MCQ', 'PICK', 'WRITTEN', 'EXPLAIN');
  END IF;
END $$;

-- CreateTable CoTeacherPreset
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

-- CreateTable CoTeacherConfig
CREATE TABLE IF NOT EXISTS "CoTeacherConfig" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT 'default',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "enableWriting" BOOLEAN NOT NULL DEFAULT true,
    "enableReading" BOOLEAN NOT NULL DEFAULT true,
    "enableListening" BOOLEAN NOT NULL DEFAULT true,
    "allowStudentSelfSetup" BOOLEAN NOT NULL DEFAULT true,
    "defaultDailyMessageLimit" INTEGER,
    "usePromptCache" BOOLEAN NOT NULL DEFAULT true,
    "sendLeaveNoticeToTelegram" BOOLEAN NOT NULL DEFAULT false,
    "subjectLabel" TEXT NOT NULL DEFAULT 'English as a Second Language - Oxford AQA IGCSE',
    "systemPromptCore" TEXT,
    "transcriptionPrompt" TEXT,
    "audioTranscriptionPrompt" TEXT,
    "closingPromptTemplate" TEXT,
    "ocrProviderOverride" TEXT,
    "ocrModelOverride" TEXT,
    "rlMaxMessagesPerQuestion" INTEGER,
    "rlMaxMessagesPerDay" INTEGER,
    "rlSystemPromptCore" TEXT,
    "rlSummaryPrompt" TEXT,
    "rlProviderOverride" TEXT,
    "rlModelOverride" TEXT,
    "rlTelegramTargetIds" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoTeacherConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable CoTeacherTask
CREATE TABLE IF NOT EXISTS "CoTeacherTask" (
    "id" TEXT NOT NULL,
    "shareCode" TEXT NOT NULL,
    "ownerId" TEXT,
    "createdByRole" "UserRole" NOT NULL DEFAULT 'INSTRUCTOR',
    "presetId" TEXT,
    "presetSlug" TEXT,
    "exerciseType" "CoTeacherExerciseType" NOT NULL DEFAULT 'EX4_ARTICLE',
    "title" TEXT NOT NULL,
    "rubric" TEXT,
    "questionText" TEXT,
    "introLine" TEXT,
    "bullets" JSONB,
    "wordTarget" TEXT,
    "customExtract" TEXT,
    "stimulusImageBytes" BYTEA,
    "stimulusImageMime" TEXT,
    "stimulusKind" TEXT,
    "audioAssetId" TEXT,
    "audioTranscript" TEXT,
    "dailyMessageLimitOverride" INTEGER,
    "telegramTargetIds" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable CoTeacherPaper
CREATE TABLE IF NOT EXISTS "CoTeacherPaper" (
    "id" TEXT NOT NULL,
    "skill" "ExerciseSkill" NOT NULL,
    "series" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT 'Oxford AQA IGCSE ESL (9280)',
    "audioAssetId" TEXT,
    "audioCuesJson" JSONB,
    "audioNote" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherPaper_pkey" PRIMARY KEY ("id")
);

-- CreateTable CoTeacherPaperQuestion
CREATE TABLE IF NOT EXISTS "CoTeacherPaperQuestion" (
    "id" TEXT NOT NULL,
    "paperId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "num" TEXT NOT NULL,
    "textIndex" INTEGER NOT NULL DEFAULT 0,
    "textNumber" INTEGER NOT NULL DEFAULT 1,
    "textTitle" TEXT NOT NULL,
    "textName" TEXT NOT NULL,
    "partIndex" INTEGER NOT NULL DEFAULT 0,
    "partIntro" TEXT,
    "parasJson" JSONB NOT NULL,
    "questionOrder" INTEGER NOT NULL DEFAULT 0,
    "type" "CoTeacherRLQuestionType" NOT NULL DEFAULT 'WRITTEN',
    "marks" INTEGER NOT NULL DEFAULT 1,
    "stem" TEXT NOT NULL,
    "optionsJson" JSONB,
    "boxes" INTEGER NOT NULL DEFAULT 1,
    "boxLabelsJson" JSONB,
    "need" INTEGER,
    "secretJson" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherPaperQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable CoTeacherSession
CREATE TABLE IF NOT EXISTS "CoTeacherSession" (
    "id" TEXT NOT NULL,
    "sessionMode" "CoTeacherSessionMode" NOT NULL DEFAULT 'WRITING_TASK',
    "taskId" TEXT,
    "paperQuestionId" TEXT,
    "studentId" TEXT NOT NULL,
    "instructorId" TEXT,
    "studentName" TEXT NOT NULL,
    "studentClass" TEXT,
    "sessionDay" TEXT NOT NULL,
    "isPreview" BOOLEAN NOT NULL DEFAULT false,
    "status" "CoTeacherSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "studentMessageCount" INTEGER NOT NULL DEFAULT 0,
    "dailyLimitSnapshot" INTEGER,
    "offeredExtractIds" JSONB,
    "rlConcern" TEXT,
    "rlInitialAnswer" TEXT,
    "rlInitialMark" TEXT,
    "rlTargetWord" TEXT,
    "rlStudentNote" TEXT,
    "rlNeedsMarkReview" BOOLEAN NOT NULL DEFAULT false,
    "rlOutcome" TEXT,
    "rlReteachNote" TEXT,
    "conductCount" INTEGER NOT NULL DEFAULT 0,
    "conductAlerted" BOOLEAN NOT NULL DEFAULT false,
    "wellbeingFlagged" BOOLEAN NOT NULL DEFAULT false,
    "wellbeingNote" TEXT,
    "distressAlerted" BOOLEAN NOT NULL DEFAULT false,
    "distressSeen" BOOLEAN NOT NULL DEFAULT false,
    "distressWords" JSONB,
    "classification" "CoTeacherClassification",
    "studentSummary" TEXT,
    "teacherReportRaw" TEXT,
    "teacherReportParsed" JSONB,
    "provider" TEXT,
    "model" TEXT,
    "totalInputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalOutputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalCacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "totalCacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "creditsCharged" INTEGER NOT NULL DEFAULT 0,
    "leaveNotifiedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable CoTeacherMessage
CREATE TABLE IF NOT EXISTS "CoTeacherMessage" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "origin" "CoTeacherMessageOrigin" NOT NULL DEFAULT 'TYPED',
    "content" TEXT NOT NULL,
    "modelContent" TEXT,
    "rawTranscription" TEXT,
    "pageType" TEXT,
    "safetyFlags" JSONB,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "cacheReadTokens" INTEGER,
    "cacheWriteTokens" INTEGER,
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoTeacherMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable CoTeacherPastPaperExtract
CREATE TABLE IF NOT EXISTS "CoTeacherPastPaperExtract" (
    "id" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "topics" JSONB NOT NULL,
    "text" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherPastPaperExtract_pkey" PRIMARY KEY ("id")
);

-- Converge pre-existing Co-Teacher tables from earlier branch schemas (safe no-op on fresh DBs)
ALTER TABLE "CoTeacherConfig"
    ADD COLUMN IF NOT EXISTS "enableWriting" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "enableReading" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "enableListening" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "audioTranscriptionPrompt" TEXT,
    ADD COLUMN IF NOT EXISTS "ocrProviderOverride" TEXT,
    ADD COLUMN IF NOT EXISTS "ocrModelOverride" TEXT,
    ADD COLUMN IF NOT EXISTS "rlMaxMessagesPerQuestion" INTEGER,
    ADD COLUMN IF NOT EXISTS "rlMaxMessagesPerDay" INTEGER,
    ADD COLUMN IF NOT EXISTS "rlSystemPromptCore" TEXT,
    ADD COLUMN IF NOT EXISTS "rlSummaryPrompt" TEXT,
    ADD COLUMN IF NOT EXISTS "rlProviderOverride" TEXT,
    ADD COLUMN IF NOT EXISTS "rlModelOverride" TEXT,
    ADD COLUMN IF NOT EXISTS "rlTelegramTargetIds" JSONB,
    ALTER COLUMN "defaultDailyMessageLimit" DROP DEFAULT,
    ALTER COLUMN "sendLeaveNoticeToTelegram" SET DEFAULT false,
    ALTER COLUMN "rlMaxMessagesPerQuestion" DROP NOT NULL,
    ALTER COLUMN "rlMaxMessagesPerQuestion" DROP DEFAULT,
    ALTER COLUMN "rlMaxMessagesPerDay" DROP NOT NULL,
    ALTER COLUMN "rlMaxMessagesPerDay" DROP DEFAULT;

ALTER TABLE "CoTeacherTask"
    ADD COLUMN IF NOT EXISTS "presetId" TEXT,
    ADD COLUMN IF NOT EXISTS "presetSlug" TEXT,
    ADD COLUMN IF NOT EXISTS "audioAssetId" TEXT,
    ADD COLUMN IF NOT EXISTS "audioTranscript" TEXT;

ALTER TABLE "CoTeacherPaper"
    ADD COLUMN IF NOT EXISTS "audioAssetId" TEXT,
    ADD COLUMN IF NOT EXISTS "audioCuesJson" JSONB,
    ADD COLUMN IF NOT EXISTS "audioNote" TEXT;

ALTER TABLE "CoTeacherSession"
    ADD COLUMN IF NOT EXISTS "sessionMode" "CoTeacherSessionMode" NOT NULL DEFAULT 'WRITING_TASK',
    ADD COLUMN IF NOT EXISTS "paperQuestionId" TEXT,
    ADD COLUMN IF NOT EXISTS "rlConcern" TEXT,
    ADD COLUMN IF NOT EXISTS "rlInitialAnswer" TEXT,
    ADD COLUMN IF NOT EXISTS "rlInitialMark" TEXT,
    ADD COLUMN IF NOT EXISTS "rlTargetWord" TEXT,
    ADD COLUMN IF NOT EXISTS "rlStudentNote" TEXT,
    ADD COLUMN IF NOT EXISTS "rlNeedsMarkReview" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "rlOutcome" TEXT,
    ADD COLUMN IF NOT EXISTS "rlReteachNote" TEXT,
    ALTER COLUMN "taskId" DROP NOT NULL;

UPDATE "CoTeacherConfig"
  SET "defaultDailyMessageLimit" = NULL,
      "rlMaxMessagesPerQuestion" = NULL,
      "rlMaxMessagesPerDay" = NULL,
      "sendLeaveNoticeToTelegram" = false
WHERE "key" = 'default';

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPreset_slug_key" ON "CoTeacherPreset"("slug");
CREATE INDEX IF NOT EXISTS "CoTeacherPreset_isActive_sortOrder_idx" ON "CoTeacherPreset"("isActive", "sortOrder");
CREATE INDEX IF NOT EXISTS "CoTeacherPreset_skill_idx" ON "CoTeacherPreset"("skill");

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherConfig_key_key" ON "CoTeacherConfig"("key");

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherTask_shareCode_key" ON "CoTeacherTask"("shareCode");
CREATE INDEX IF NOT EXISTS "CoTeacherTask_ownerId_isActive_createdAt_idx" ON "CoTeacherTask"("ownerId", "isActive", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherTask_createdByRole_isActive_idx" ON "CoTeacherTask"("createdByRole", "isActive");
CREATE INDEX IF NOT EXISTS "CoTeacherTask_presetId_idx" ON "CoTeacherTask"("presetId");
CREATE INDEX IF NOT EXISTS "CoTeacherTask_audioAssetId_idx" ON "CoTeacherTask"("audioAssetId");

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPaper_fileKey_key" ON "CoTeacherPaper"("fileKey");
CREATE INDEX IF NOT EXISTS "CoTeacherPaper_skill_isActive_sortOrder_idx" ON "CoTeacherPaper"("skill", "isActive", "sortOrder");
CREATE INDEX IF NOT EXISTS "CoTeacherPaper_audioAssetId_idx" ON "CoTeacherPaper"("audioAssetId");

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPaperQuestion_paperId_externalId_key" ON "CoTeacherPaperQuestion"("paperId", "externalId");
CREATE INDEX IF NOT EXISTS "CoTeacherPaperQuestion_paperId_isActive_questionOrder_idx" ON "CoTeacherPaperQuestion"("paperId", "isActive", "questionOrder");

CREATE INDEX IF NOT EXISTS "CoTeacherSession_taskId_idx" ON "CoTeacherSession"("taskId");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_studentId_taskId_sessionDay_idx" ON "CoTeacherSession"("studentId", "taskId", "sessionDay");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_studentId_paperQuestionId_sessionDay_idx" ON "CoTeacherSession"("studentId", "paperQuestionId", "sessionDay");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_sessionMode_createdAt_idx" ON "CoTeacherSession"("sessionMode", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_instructorId_createdAt_idx" ON "CoTeacherSession"("instructorId", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_status_createdAt_idx" ON "CoTeacherSession"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_wellbeingFlagged_createdAt_idx" ON "CoTeacherSession"("wellbeingFlagged", "createdAt");

CREATE INDEX IF NOT EXISTS "CoTeacherMessage_sessionId_createdAt_idx" ON "CoTeacherMessage"("sessionId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPastPaperExtract_externalKey_key" ON "CoTeacherPastPaperExtract"("externalKey");
CREATE INDEX IF NOT EXISTS "CoTeacherPastPaperExtract_isActive_idx" ON "CoTeacherPastPaperExtract"("isActive");

-- Foreign Keys
DO $$ BEGIN
  ALTER TABLE "CoTeacherTask" ADD CONSTRAINT "CoTeacherTask_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherTask" ADD CONSTRAINT "CoTeacherTask_presetId_fkey" FOREIGN KEY ("presetId") REFERENCES "CoTeacherPreset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherTask" ADD CONSTRAINT "CoTeacherTask_audioAssetId_fkey" FOREIGN KEY ("audioAssetId") REFERENCES "ExerciseAudioAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherPaper" ADD CONSTRAINT "CoTeacherPaper_audioAssetId_fkey" FOREIGN KEY ("audioAssetId") REFERENCES "ExerciseAudioAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherPaperQuestion" ADD CONSTRAINT "CoTeacherPaperQuestion_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "CoTeacherPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "CoTeacherTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_paperQuestionId_fkey" FOREIGN KEY ("paperQuestionId") REFERENCES "CoTeacherPaperQuestion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherMessage" ADD CONSTRAINT "CoTeacherMessage_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CoTeacherSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
