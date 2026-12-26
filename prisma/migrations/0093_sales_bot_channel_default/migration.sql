-- ערוץ שליחת בוט המכירות: מעבר לברירת מחדל "greenapi" (ילידי, ממופע הפרויקט).
-- משנה את ברירת המחדל לרשומות חדשות, ומסב רשומות ישנות שנותרו עם ברירת המחדל
-- הקודמת ("inforu") ל-"greenapi". תוספתי ובטוח — הבוט כבוי/dryRun.

ALTER TABLE "ProjectSalesBot" ALTER COLUMN "channel" SET DEFAULT 'greenapi';

UPDATE "ProjectSalesBot" SET "channel" = 'greenapi' WHERE "channel" = 'inforu';
