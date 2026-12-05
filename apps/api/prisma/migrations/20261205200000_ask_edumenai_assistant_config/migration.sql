-- CreateTable (Additive-Only for Ask-EdumenAI floating assistant widget)
CREATE TABLE IF NOT EXISTS "AssistantConfig" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL DEFAULT 'default',
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "title" TEXT NOT NULL DEFAULT 'Ask EdumenAI Writing Assistant',
    "subtitle" TEXT NOT NULL DEFAULT 'Your personal assistant for Oxford AQA IGCSE ESL Writing — mark schemes, grammar, punctuation, writing techniques, and exam strategy.',
    "scopeNotice" TEXT NOT NULL DEFAULT 'I can help with Oxford AQA ESL Writing only. For Reading, Listening, or Speaking — those are coming soon!',
    "welcomeMessage" TEXT NOT NULL,
    "systemPrompt" TEXT NOT NULL,
    "quickQuestions" JSONB NOT NULL,
    "maxHistoryMessages" INTEGER NOT NULL DEFAULT 16,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssistantConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AssistantConfig_key_key" ON "AssistantConfig"("key");
