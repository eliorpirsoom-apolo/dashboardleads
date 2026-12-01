-- בריף פרויקט — רשומה אחת לכל פרויקט (1:1), גלוי לכל המשרד. אידמפוטנטי.
CREATE TABLE IF NOT EXISTS "ProjectBrief" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "overview" TEXT,
  "advantages" TEXT,
  "disadvantages" TEXT,
  "audienceFocus" TEXT,
  "notes" TEXT,
  "updatedById" TEXT,
  "updatedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectBrief_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectBrief_projectId_key" ON "ProjectBrief"("projectId");
DO $$ BEGIN
  ALTER TABLE "ProjectBrief" ADD CONSTRAINT "ProjectBrief_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
