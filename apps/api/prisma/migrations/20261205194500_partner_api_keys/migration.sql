-- CreateTable PartnerApiKey (Strictly Additive)
CREATE TABLE IF NOT EXISTS "PartnerApiKey" (
  "id" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "partnerSlug" TEXT,
  "keyPrefix" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "scopes" TEXT[] NOT NULL,
  "rateLimitPerMin" INTEGER NOT NULL DEFAULT 30,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "expiresAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PartnerApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "PartnerApiKey_keyHash_key"
  ON "PartnerApiKey"("keyHash");

CREATE INDEX IF NOT EXISTS "PartnerApiKey_ownerId_isActive_idx"
  ON "PartnerApiKey"("ownerId", "isActive");

CREATE INDEX IF NOT EXISTS "PartnerApiKey_partnerSlug_idx"
  ON "PartnerApiKey"("partnerSlug");

-- AddForeignKey
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PartnerApiKey_ownerId_fkey'
  ) THEN
    ALTER TABLE "PartnerApiKey"
      ADD CONSTRAINT "PartnerApiKey_ownerId_fkey"
      FOREIGN KEY ("ownerId") REFERENCES "User"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
