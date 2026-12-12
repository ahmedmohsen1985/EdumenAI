ALTER TABLE "ReadingMarkScheme" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS "ReadingMarkScheme_ownerId_isActive_sortOrder_idx" ON "ReadingMarkScheme"("ownerId", "isActive", "sortOrder");
