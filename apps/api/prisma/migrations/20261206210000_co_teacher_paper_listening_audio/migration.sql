-- AlterTable: CoTeacherPaper (Additive audio recording & extract cue timestamps for Listening)
ALTER TABLE "CoTeacherPaper" ADD COLUMN IF NOT EXISTS "audioBytes" BYTEA;
ALTER TABLE "CoTeacherPaper" ADD COLUMN IF NOT EXISTS "audioMime" TEXT;
ALTER TABLE "CoTeacherPaper" ADD COLUMN IF NOT EXISTS "audioCuesJson" JSONB;
ALTER TABLE "CoTeacherPaper" ADD COLUMN IF NOT EXISTS "audioNote" TEXT;
