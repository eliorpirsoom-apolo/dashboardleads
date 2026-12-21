-- בוט מכירות AI לוואטסאפ (שלב 1): שתי טבלאות חדשות בלבד, ללא שינוי בטבלאות
-- קיימות. ProjectSalesBot = הגדרת הבוט והידע (1:1 לפרויקט, כבוי כברירת מחדל,
-- dryRun=true). LeadConversation = מצב שיחת הבוט מול הליד (1:1 לליד).
-- כל השליחה האמיתית מחוברת רק בשלב מאוחר — הטבלאות כאן אינן מפעילות דבר.

CREATE TABLE IF NOT EXISTS "ProjectSalesBot" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "dryRun" BOOLEAN NOT NULL DEFAULT true,
  "channel" TEXT NOT NULL DEFAULT 'inforu',
  "senderPhone" TEXT,
  "openerTemplateName" TEXT,
  "systemPromptExtra" TEXT,
  "apartmentsCount" INTEGER,
  "balconySqm" DOUBLE PRECISION,
  "occupancy" TEXT,
  "area" TEXT,
  "parking" INTEGER,
  "quietStartHour" INTEGER NOT NULL DEFAULT 8,
  "quietEndHour" INTEGER NOT NULL DEFAULT 21,
  "maxMessagesPerConversation" INTEGER NOT NULL DEFAULT 20,
  "maxMessagesPerDay" INTEGER NOT NULL DEFAULT 6,
  "handoffMarketerPhone" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectSalesBot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectSalesBot_projectId_key" ON "ProjectSalesBot"("projectId");

DO $$ BEGIN
  ALTER TABLE "ProjectSalesBot" ADD CONSTRAINT "ProjectSalesBot_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE TABLE IF NOT EXISTS "LeadConversation" (
  "id" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'new',
  "slots" TEXT,
  "messageCount" INTEGER NOT NULL DEFAULT 0,
  "lastInboundAt" TIMESTAMP(3),
  "lastOutboundAt" TIMESTAMP(3),
  "sessionExpiresAt" TIMESTAMP(3),
  "optedOut" BOOLEAN NOT NULL DEFAULT false,
  "handoffReason" TEXT,
  "assignedMarketerId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LeadConversation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "LeadConversation_leadId_key" ON "LeadConversation"("leadId");
CREATE INDEX IF NOT EXISTS "LeadConversation_state_idx" ON "LeadConversation"("state");

DO $$ BEGIN
  ALTER TABLE "LeadConversation" ADD CONSTRAINT "LeadConversation_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;
