-- דוח תקופתי לפרויקט — רשומה אחת לכל פרויקט (1:1). אידמפוטנטי.
CREATE TABLE IF NOT EXISTS "ProjectReport" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "frequency" TEXT NOT NULL DEFAULT 'off',
  "recipient" TEXT,
  "meetingStatusId" TEXT,
  "sendHour" INTEGER NOT NULL DEFAULT 8,
  "weekday" INTEGER NOT NULL DEFAULT 0,
  "lastSentOn" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectReport_projectId_key" ON "ProjectReport"("projectId");
DO $$ BEGIN
  ALTER TABLE "ProjectReport" ADD CONSTRAINT "ProjectReport_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
