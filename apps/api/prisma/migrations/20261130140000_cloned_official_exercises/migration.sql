-- AlterTable
ALTER TABLE "Exercise" ADD COLUMN IF NOT EXISTS "sourceExerciseId" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Exercise_sourceExerciseId_idx" ON "Exercise"("sourceExerciseId");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Exercise_sourceExerciseId_fkey'
  ) THEN
    ALTER TABLE "Exercise"
      ADD CONSTRAINT "Exercise_sourceExerciseId_fkey"
      FOREIGN KEY ("sourceExerciseId") REFERENCES "Exercise"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
