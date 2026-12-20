-- זהות הבוט: שם הנציג שהבוט מזדהה בו, ושם היזם/חברה (למשל "מונה מבית ארזי
-- הנגב"). שתי עמודות אופציונליות בלבד על ProjectSalesBot; ללא שינוי אחר.

ALTER TABLE "ProjectSalesBot" ADD COLUMN IF NOT EXISTS "repName" TEXT;
ALTER TABLE "ProjectSalesBot" ADD COLUMN IF NOT EXISTS "developerName" TEXT;
