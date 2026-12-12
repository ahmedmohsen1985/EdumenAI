CREATE INDEX IF NOT EXISTS "EvaluationReport_createdAt_idx" ON "EvaluationReport"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Submission_studentId_isPreview_createdAt_idx" ON "Submission"("studentId", "isPreview", "createdAt" DESC);
