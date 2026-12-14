-- אוטומציות פר-פרויקט: עמודת projectId אופציונלית (null = כל הפרויקטים של הלקוח;
-- אחרת האוטומציה רצה רק על לידים של אותו פרויקט). מחיקת פרויקט מוחקת את
-- האוטומציות המשויכות אליו (Cascade); אוטומציות כלליות (null) לא מושפעות.

ALTER TABLE "Automation" ADD COLUMN IF NOT EXISTS "projectId" TEXT;

CREATE INDEX IF NOT EXISTS "Automation_projectId_idx" ON "Automation"("projectId");

DO $$
BEGIN
  ALTER TABLE "Automation"
    ADD CONSTRAINT "Automation_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
