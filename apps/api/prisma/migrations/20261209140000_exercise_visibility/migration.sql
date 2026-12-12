ALTER TABLE "Exercise" ADD COLUMN IF NOT EXISTS "isVisible" BOOLEAN NOT NULL DEFAULT true;
CREATE INDEX IF NOT EXISTS "Exercise_isVisible_idx" ON "Exercise"("isVisible");
