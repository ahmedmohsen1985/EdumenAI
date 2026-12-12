ALTER TABLE "Exercise" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "Exercise_sortOrder_createdAt_idx" ON "Exercise"("sortOrder", "createdAt");
