-- Additive migration for Universal Full-Paper PDF Grader (Writing 9280/W & Reading 9280/R)
ALTER TABLE "Exercise"
ADD COLUMN IF NOT EXISTS "isSystemPaperTool" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "EvaluationReport"
ADD COLUMN IF NOT EXISTS "paperGradingResult" JSONB;

CREATE TABLE IF NOT EXISTS "UniversalPromptExercise" (
    "id" TEXT NOT NULL,
    "skill" "ExerciseSkill" NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "totalMarks" INTEGER NOT NULL,
    "contentMax" INTEGER,
    "languageMax" INTEGER,
    "questionRange" TEXT,
    "attachPdfToEvaluator" BOOLEAN NOT NULL DEFAULT false,
    "prompts" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UniversalPromptExercise_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UniversalPromptExercise_skill_code_key"
ON "UniversalPromptExercise"("skill", "code");

CREATE INDEX IF NOT EXISTS "UniversalPromptExercise_skill_isActive_sortOrder_idx"
ON "UniversalPromptExercise"("skill", "isActive", "sortOrder");

CREATE TABLE IF NOT EXISTS "ReadingMarkScheme" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT,
    "title" TEXT NOT NULL,
    "paperCode" TEXT NOT NULL,
    "examSession" TEXT,
    "totalMarks" INTEGER NOT NULL DEFAULT 60,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sections" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReadingMarkScheme_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ReadingMarkScheme_ownerId_isActive_idx"
ON "ReadingMarkScheme"("ownerId", "isActive");

CREATE INDEX IF NOT EXISTS "ReadingMarkScheme_paperCode_idx"
ON "ReadingMarkScheme"("paperCode");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ReadingMarkScheme_ownerId_fkey'
    ) THEN
        ALTER TABLE "ReadingMarkScheme"
        ADD CONSTRAINT "ReadingMarkScheme_ownerId_fkey"
        FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "PaperSubmissionAsset" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "sourcePdf" BYTEA NOT NULL,
    "fileName" TEXT NOT NULL,
    "pageCount" INTEGER NOT NULL,
    "fileSizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaperSubmissionAsset_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaperSubmissionAsset_submissionId_key"
ON "PaperSubmissionAsset"("submissionId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PaperSubmissionAsset_submissionId_fkey'
    ) THEN
        ALTER TABLE "PaperSubmissionAsset"
        ADD CONSTRAINT "PaperSubmissionAsset_submissionId_fkey"
        FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
