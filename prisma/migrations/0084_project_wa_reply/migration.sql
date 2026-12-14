-- Per-project WhatsApp instance (Green API) + auto-reply to unanswered leads.
-- The reply is sent TO the lead, FROM the project's own number (sender resolves
-- project instance → client instance → none). Once per lead (noAnswerReplyAt).

CREATE TABLE IF NOT EXISTS "ProjectWhatsapp" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "waInstanceId" TEXT,
  "waApiToken" TEXT,
  "waStatus" TEXT NOT NULL DEFAULT 'disconnected',
  "waLastError" TEXT,
  "noAnswerEnabled" BOOLEAN NOT NULL DEFAULT false,
  "noAnswerText" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectWhatsapp_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectWhatsapp_projectId_key" ON "ProjectWhatsapp"("projectId");

DO $$ BEGIN
  ALTER TABLE "ProjectWhatsapp" ADD CONSTRAINT "ProjectWhatsapp_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- Dedup marker: when the no-answer auto-reply was sent for this lead (null = not yet).
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "noAnswerReplyAt" TIMESTAMP(3);
