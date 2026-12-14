-- מרשם מופעי הוואטסאפ המרכזי (מופע Green API אחד לכל לקוח / פרויקט).
CREATE TABLE IF NOT EXISTS "WhatsappInstance" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "clientId" TEXT,
  "projectId" TEXT,
  "idInstance" TEXT NOT NULL,
  "apiToken" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'disconnected',
  "label" TEXT,
  "phone" TEXT,
  "lastError" TEXT,
  "expiresOn" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WhatsappInstance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "WhatsappInstance_clientId_key" ON "WhatsappInstance"("clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsappInstance_projectId_key" ON "WhatsappInstance"("projectId");
CREATE INDEX IF NOT EXISTS "WhatsappInstance_idInstance_idx" ON "WhatsappInstance"("idInstance");

DO $$ BEGIN
  ALTER TABLE "WhatsappInstance" ADD CONSTRAINT "WhatsappInstance_clientId_fkey"
    FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "WhatsappInstance" ADD CONSTRAINT "WhatsappInstance_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- העברת המופעים הקיימים פנימה (idempotent). המקורות הישנים נשארים — דו-קריאה.
-- פר-לקוח: Integration kind='whatsapp' (config JSON עם idInstance/apiToken).
INSERT INTO "WhatsappInstance" ("id", "scope", "clientId", "idInstance", "apiToken", "status", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'client', "clientId",
       (config::jsonb->>'idInstance'), (config::jsonb->>'apiToken'),
       'connected', now(), now()
FROM "Integration"
WHERE kind = 'whatsapp' AND status = 'connected' AND config IS NOT NULL
  AND (config::jsonb->>'idInstance') IS NOT NULL
  AND (config::jsonb->>'apiToken') IS NOT NULL
ON CONFLICT ("clientId") DO NOTHING;

-- פר-פרויקט: ProjectWhatsapp (עמודות waInstanceId/waApiToken).
INSERT INTO "WhatsappInstance" ("id", "scope", "projectId", "idInstance", "apiToken", "status", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'project', "projectId", "waInstanceId", "waApiToken",
       CASE WHEN "waStatus" = 'connected' THEN 'connected' ELSE 'disconnected' END,
       now(), now()
FROM "ProjectWhatsapp"
WHERE "waInstanceId" IS NOT NULL AND "waApiToken" IS NOT NULL
ON CONFLICT ("projectId") DO NOTHING;
