-- שלב 2 — המנוע המשותף: הוצאת מדיה יומית פר-קמפיין + מיפוי קמפיין→פרויקט.
-- אידמפוטנטי (CREATE TABLE/INDEX IF NOT EXISTS + הוספת FK עם הגנה מפני כפילות).

-- הוצאה יומית פר-קמפיין, מנורמלת לפרויקט (projectId=null = טרם שויך).
CREATE TABLE IF NOT EXISTS "DailyAdSpend" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "campaignName" TEXT NOT NULL,
  "externalId" TEXT,
  "projectId" TEXT,
  "spend" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "impressions" INTEGER NOT NULL DEFAULT 0,
  "leads" INTEGER NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'ILS',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DailyAdSpend_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DailyAdSpend_clientId_source_date_campaignName_key"
  ON "DailyAdSpend"("clientId", "source", "date", "campaignName");
CREATE INDEX IF NOT EXISTS "DailyAdSpend_projectId_date_idx" ON "DailyAdSpend"("projectId", "date");
CREATE INDEX IF NOT EXISTS "DailyAdSpend_clientId_date_idx" ON "DailyAdSpend"("clientId", "date");
DO $$ BEGIN
  ALTER TABLE "DailyAdSpend" ADD CONSTRAINT "DailyAdSpend_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "DailyAdSpend" ADD CONSTRAINT "DailyAdSpend_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- מיפוי קמפיין→פרויקט (נלמד מהלידים או ידני).
CREATE TABLE IF NOT EXISTS "CampaignProjectMap" (
  "id" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "campaignName" TEXT NOT NULL,
  "projectId" TEXT,
  "manual" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CampaignProjectMap_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CampaignProjectMap_clientId_source_campaignName_key"
  ON "CampaignProjectMap"("clientId", "source", "campaignName");
CREATE INDEX IF NOT EXISTS "CampaignProjectMap_clientId_projectId_idx"
  ON "CampaignProjectMap"("clientId", "projectId");
DO $$ BEGIN
  ALTER TABLE "CampaignProjectMap" ADD CONSTRAINT "CampaignProjectMap_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "CampaignProjectMap" ADD CONSTRAINT "CampaignProjectMap_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
