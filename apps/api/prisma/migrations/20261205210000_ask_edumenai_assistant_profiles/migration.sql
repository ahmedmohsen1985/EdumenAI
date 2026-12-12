-- CreateTable (Additive-Only for dynamic Ask-EdumenAI multi-skill profiles)
CREATE TABLE IF NOT EXISTS "AssistantProfile" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "skill" "ExerciseSkill",
    "title" TEXT NOT NULL,
    "subtitle" TEXT NOT NULL,
    "scopeNotice" TEXT NOT NULL DEFAULT '',
    "welcomeMessage" TEXT NOT NULL,
    "systemPrompt" TEXT NOT NULL,
    "quickQuestions" JSONB NOT NULL,
    "highlightTags" JSONB,
    "providerOverride" TEXT,
    "modelOverride" TEXT,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssistantProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AssistantProfile_slug_key" ON "AssistantProfile"("slug");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssistantProfile_isEnabled_sortOrder_idx" ON "AssistantProfile"("isEnabled", "sortOrder");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssistantProfile_skill_idx" ON "AssistantProfile"("skill");
