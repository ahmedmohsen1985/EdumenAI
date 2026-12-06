-- CreateEnum (Additive-Only for Reading & Listening Co-Teacher Bank)
DO $$ BEGIN
  CREATE TYPE "CoTeacherSessionMode" AS ENUM ('WRITING_TASK', 'RL_QUESTION');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "CoTeacherRLQuestionType" AS ENUM ('MCQ', 'PICK', 'WRITTEN', 'EXPLAIN');
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- AlterTable: CoTeacherConfig (Additive columns)
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "enableWriting" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "enableReading" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "enableListening" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlMaxMessagesPerQuestion" INTEGER NOT NULL DEFAULT 12;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlMaxMessagesPerDay" INTEGER NOT NULL DEFAULT 40;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlSystemPromptCore" TEXT;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlSummaryPrompt" TEXT;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlProviderOverride" TEXT;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlModelOverride" TEXT;
ALTER TABLE "CoTeacherConfig" ADD COLUMN IF NOT EXISTS "rlTelegramTargetIds" JSONB;

-- CreateTable: CoTeacherPaper
CREATE TABLE IF NOT EXISTS "CoTeacherPaper" (
    "id" TEXT NOT NULL,
    "skill" "ExerciseSkill" NOT NULL,
    "series" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT 'Oxford AQA IGCSE ESL (9280)',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoTeacherPaper_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPaper_fileKey_key" ON "CoTeacherPaper"("fileKey");
CREATE INDEX IF NOT EXISTS "CoTeacherPaper_skill_isActive_sortOrder_idx" ON "CoTeacherPaper"("skill", "isActive", "sortOrder");

-- CreateTable: CoTeacherPaperQuestion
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

CREATE UNIQUE INDEX IF NOT EXISTS "CoTeacherPaperQuestion_paperId_externalId_key" ON "CoTeacherPaperQuestion"("paperId", "externalId");
CREATE INDEX IF NOT EXISTS "CoTeacherPaperQuestion_paperId_isActive_questionOrder_idx" ON "CoTeacherPaperQuestion"("paperId", "isActive", "questionOrder");

DO $$ BEGIN
  ALTER TABLE "CoTeacherPaperQuestion" ADD CONSTRAINT "CoTeacherPaperQuestion_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "CoTeacherPaper"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- AlterTable: CoTeacherSession (Additive columns + nullable taskId for RL sessions)
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "sessionMode" "CoTeacherSessionMode" NOT NULL DEFAULT 'WRITING_TASK';
ALTER TABLE "CoTeacherSession" ALTER COLUMN "taskId" DROP NOT NULL;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "paperQuestionId" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlConcern" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlInitialAnswer" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlInitialMark" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlTargetWord" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlStudentNote" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlNeedsMarkReview" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlOutcome" TEXT;
ALTER TABLE "CoTeacherSession" ADD COLUMN IF NOT EXISTS "rlReteachNote" TEXT;

CREATE INDEX IF NOT EXISTS "CoTeacherSession_studentId_paperQuestionId_sessionDay_idx" ON "CoTeacherSession"("studentId", "paperQuestionId", "sessionDay");
CREATE INDEX IF NOT EXISTS "CoTeacherSession_sessionMode_createdAt_idx" ON "CoTeacherSession"("sessionMode", "createdAt");

DO $$ BEGIN
  ALTER TABLE "CoTeacherSession" ADD CONSTRAINT "CoTeacherSession_paperQuestionId_fkey" FOREIGN KEY ("paperQuestionId") REFERENCES "CoTeacherPaperQuestion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
