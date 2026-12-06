-- AlterEnum (Additive-Only for Co-Teacher notifications)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CO_TEACHER_CONDUCT_ALERT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CO_TEACHER_WELLBEING_ALERT';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'CO_TEACHER_REPORT';

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "CoTeacherExerciseType" AS ENUM ('EX1_PHOTO', 'EX2_EMAIL', 'EX3_BLOG', 'EX3_REPORT', 'EX4_ARTICLE');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "CoTeacherSessionStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'TERMINATED_CONDUCT', 'ABANDONED');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "CoTeacherMessageOrigin" AS ENUM ('TYPED', 'HANDWRITING_SCAN', 'SYSTEM_OPENING', 'SYSTEM_FINISH');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "CoTeacherClassification" AS ENUM ('EXCELLENT', 'AVERAGE', 'NEEDS_SUPPORT');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- CreateTable: CoTeacherConfig
CREATE TABLE IF NOT EXISTS "CoTeacherConfig" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT 'default',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "allowStudentSelfSetup" BOOLEAN NOT NULL DEFAULT true,
    "defaultDailyMessageLimit" INTEGER DEFAULT 10,
    "usePromptCache" BOOLEAN NOT NULL DEFAULT true,
    "sendLeaveNoticeToTelegram" BOOLEAN NOT NULL DEFAULT true,
    "subjectLabel" TEXT NOT NULL DEFAULT 'English as a Second Language - Oxford AQA IGCSE',
    "systemPromptCore" TEXT,
    "transcriptionPrompt" TEXT,
    "closingPromptTemplate" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoTeacherConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable: CoTeacherTask
CREATE TABLE IF NOT EXISTS "CoTeacherTask" (
    "id" TEXT NOT NULL,
    "shareCode" TEXT NOT NULL,
    "ownerId" TEXT,
    "createdByRole" "UserRole" NOT NULL DEFAULT 'INSTRUCTOR',
    "exerciseType" "CoTeacherExerciseType" NOT NULL,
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
    "dailyMessageLimitOverride" INTEGER,
    "telegramTargetIds" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable: CoTeacherSession
CREATE TABLE IF NOT EXISTS "CoTeacherSession" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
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

-- CreateTable: CoTeacherMessage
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

-- CreateTable: CoTeacherPastPaperExtract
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

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherConfig_key_key" ON "CoTeacherConfig"("key");
CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherTask_shareCode_key" ON "CoTeacherTask"("shareCode");
CREATE INDEX IF NOT EXISTS "CoTeacherTask_ownerId_isActive_createdAt_idx" ON "CoTeacherTask"("ownerId", "isActive", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherTask_createdByRole_isActive_idx" ON "CoTeacherTask"("createdByRole", "isActive");

CREATE INDEX IF NOT EXISTS "CoTeacherSession_studentId_taskId_sessionDay_idx" ON "CoTeacherSession"("studentId", "taskId", "sessionDay");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_instructorId_createdAt_idx" ON "CoTeacherSession"("instructorId", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_status_createdAt_idx" ON "CoTeacherSession"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_wellbeingFlagged_createdAt_idx" ON "CoTeacherSession"("wellbeingFlagged", "createdAt");

CREATE INDEX IF NOT EXISTS "CoTeacherMessage_sessionId_createdAt_idx" ON "CoTeacherMessage"("sessionId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPastPaperExtract_externalKey_key" ON "CoTeacherPastPaperExtract"("externalKey");
CREATE INDEX IF NOT EXISTS "CoTeacherPastPaperExtract_isActive_idx" ON "CoTeacherPastPaperExtract"("isActive");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "CoTeacherTask" ADD CONSTRAINT "CoTeacherTask_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "CoTeacherTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_instructorId_fkey" FOREIGN KEY ("instructorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  ALTER TABLE "CoTeacherMessage" ADD CONSTRAINT "CoTeacherMessage_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "CoTeacherSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
