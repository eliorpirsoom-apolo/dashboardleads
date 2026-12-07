-- תוכן סושיאל פאזה A — שדות מקור לפוסט (משיכה אוטומטית מפייסבוק/אינסטגרם).
-- אידמפוטנטי (ADD COLUMN IF NOT EXISTS + unique index IF NOT EXISTS).

ALTER TABLE "SocialPost" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE "SocialPost" ADD COLUMN IF NOT EXISTS "externalId" TEXT;
ALTER TABLE "SocialPost" ADD COLUMN IF NOT EXISTS "permalink" TEXT;

-- NULL של externalId (הזנה ידנית) אינו מתנגש ב-Postgres, אז השורות הידניות בטוחות.
CREATE UNIQUE INDEX IF NOT EXISTS "SocialPost_clientId_source_externalId_key"
  ON "SocialPost"("clientId", "source", "externalId");
