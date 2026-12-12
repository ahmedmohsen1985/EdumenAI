-- CreateTable: AssistantKnowledgeEntry (strictly additive & idempotent)
CREATE TABLE IF NOT EXISTS "AssistantKnowledgeEntry" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'custom',
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "content" TEXT NOT NULL,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AssistantKnowledgeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "AssistantKnowledgeEntry_profileId_code_key" ON "AssistantKnowledgeEntry"("profileId", "code");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "AssistantKnowledgeEntry_profileId_isEnabled_category_idx" ON "AssistantKnowledgeEntry"("profileId", "isEnabled", "category");

-- AddForeignKey
DO $$
BEGIN
    ALTER TABLE "AssistantKnowledgeEntry"
    ADD CONSTRAINT "AssistantKnowledgeEntry_profileId_fkey"
    FOREIGN KEY ("profileId") REFERENCES "AssistantProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
