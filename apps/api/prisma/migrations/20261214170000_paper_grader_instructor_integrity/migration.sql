ALTER TABLE "PaperGraderInstructorSetting"
  ADD COLUMN IF NOT EXISTS "integrityEnabled" BOOLEAN NOT NULL DEFAULT false;
