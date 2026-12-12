-- Add customizable per-exercise Writing protocol module overrides to CoTeacherConfig
ALTER TABLE "CoTeacherConfig"
ADD COLUMN IF NOT EXISTS "writingModuleOverrides" JSONB;
