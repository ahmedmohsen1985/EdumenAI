ALTER TABLE "CoTeacherTask" ADD COLUMN IF NOT EXISTS "isPublished" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "CoTeacherTask_createdByRole_isPublished_isActive_idx" ON "CoTeacherTask"("createdByRole", "isPublished", "isActive");
UPDATE "CoTeacherTask" SET "isPublished" = true WHERE "createdByRole" = 'INSTRUCTOR';
