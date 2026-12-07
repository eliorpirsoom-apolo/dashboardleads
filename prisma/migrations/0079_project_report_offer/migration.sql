-- דוח תקופתי לפרויקט: סטטוס "הצעת רכישה" (ספירת מעברים אליו, כמו "פגישה").
ALTER TABLE "ProjectReport" ADD COLUMN IF NOT EXISTS "offerStatusId" TEXT;
