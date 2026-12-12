-- CreateTable: ExerciseAudioAsset (strictly additive & idempotent)
CREATE TABLE IF NOT EXISTS "ExerciseAudioAsset" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL DEFAULT 'audio/mpeg',
    "sizeBytes" INTEGER NOT NULL,
    "audioBytes" BYTEA NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExerciseAudioAsset_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ExerciseAudioAsset_createdAt_idx" ON "ExerciseAudioAsset"("createdAt");

-- CreateTable: InteractiveAttemptState (strictly additive & idempotent)
CREATE TABLE IF NOT EXISTS "InteractiveAttemptState" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "skill" "ExerciseSkill" NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'correcting',
    "examMark" INTEGER NOT NULL,
    "totalMarks" INTEGER NOT NULL,
    "firstAnswers" JSONB NOT NULL,
    "questionStates" JSONB NOT NULL,
    "sectionScores" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InteractiveAttemptState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InteractiveAttemptState_submissionId_key" ON "InteractiveAttemptState"("submissionId");
CREATE INDEX IF NOT EXISTS "InteractiveAttemptState_skill_stage_idx" ON "InteractiveAttemptState"("skill", "stage");

DO $$
BEGIN
    ALTER TABLE "InteractiveAttemptState"
    ADD CONSTRAINT "InteractiveAttemptState_submissionId_fkey"
    FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
