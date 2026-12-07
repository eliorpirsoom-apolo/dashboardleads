-- מודול "תוכן סושיאל" — מעקב פרסום תוכן לעמודי הלקוח (FB/IG/טיקטוק), משרד בלבד.
-- אידמפוטנטי (CREATE TABLE/INDEX IF NOT EXISTS + הוספת FK עם הגנה מפני כפילות).

CREATE TABLE IF NOT EXISTS "SocialPost" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "facebook" BOOLEAN NOT NULL DEFAULT false,
  "instagram" BOOLEAN NOT NULL DEFAULT false,
  "tiktok" BOOLEAN NOT NULL DEFAULT false,
  "caption" TEXT,
  "mediaUrls" TEXT,
  "note" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SocialPost_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "SocialPost_clientId_date_idx" ON "SocialPost"("clientId", "date");
CREATE INDEX IF NOT EXISTS "SocialPost_date_idx" ON "SocialPost"("date");
DO $$ BEGIN
  ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
