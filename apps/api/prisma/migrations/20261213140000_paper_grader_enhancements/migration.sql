-- Idempotent migration for Full Paper Grader enhancements:
-- instructor visibility settings, student assignments, and multi-instructor submissions

CREATE TABLE IF NOT EXISTS "PaperGraderInstructorSetting" (
    "id" TEXT NOT NULL,
    "instructorId" TEXT NOT NULL,
    "skill" "ExerciseSkill" NOT NULL,
    "isVisible" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaperGraderInstructorSetting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaperGraderInstructorSetting_instructorId_skill_key"
ON "PaperGraderInstructorSetting"("instructorId", "skill");

CREATE INDEX IF NOT EXISTS "PaperGraderInstructorSetting_skill_isVisible_idx"
ON "PaperGraderInstructorSetting"("skill", "isVisible");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PaperGraderInstructorSetting_instructorId_fkey'
    ) THEN
        ALTER TABLE "PaperGraderInstructorSetting"
        ADD CONSTRAINT "PaperGraderInstructorSetting_instructorId_fkey"
        FOREIGN KEY ("instructorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "PaperGraderAssignment" (
    "id" TEXT NOT NULL,
    "instructorId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "skill" "ExerciseSkill" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaperGraderAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaperGraderAssignment_instructorId_studentId_skill_key"
ON "PaperGraderAssignment"("instructorId", "studentId", "skill");

CREATE INDEX IF NOT EXISTS "PaperGraderAssignment_studentId_skill_idx"
ON "PaperGraderAssignment"("studentId", "skill");

CREATE INDEX IF NOT EXISTS "PaperGraderAssignment_instructorId_skill_idx"
ON "PaperGraderAssignment"("instructorId", "skill");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PaperGraderAssignment_instructorId_fkey'
    ) THEN
        ALTER TABLE "PaperGraderAssignment"
        ADD CONSTRAINT "PaperGraderAssignment_instructorId_fkey"
        FOREIGN KEY ("instructorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'PaperGraderAssignment_studentId_fkey'
    ) THEN
        ALTER TABLE "PaperGraderAssignment"
        ADD CONSTRAINT "PaperGraderAssignment_studentId_fkey"
        FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS "SubmissionInstructor" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "instructorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubmissionInstructor_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SubmissionInstructor_submissionId_instructorId_key"
ON "SubmissionInstructor"("submissionId", "instructorId");

CREATE INDEX IF NOT EXISTS "SubmissionInstructor_instructorId_createdAt_idx"
ON "SubmissionInstructor"("instructorId", "createdAt");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'SubmissionInstructor_submissionId_fkey'
    ) THEN
        ALTER TABLE "SubmissionInstructor"
        ADD CONSTRAINT "SubmissionInstructor_submissionId_fkey"
        FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'SubmissionInstructor_instructorId_fkey'
    ) THEN
        ALTER TABLE "SubmissionInstructor"
        ADD CONSTRAINT "SubmissionInstructor_instructorId_fkey"
        FOREIGN KEY ("instructorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
