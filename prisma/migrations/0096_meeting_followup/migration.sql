-- פולו-אפ אחרי פגישה: נדנוד לסוכן המשויך זמן מה אחרי שפגישה (עם ליד) הסתיימה.
-- מתג + עיכוב ב-AiAgentConfig, וחותמת על Task כדי שהנדנוד יישלח פעם אחת.
-- תוספתי ובטוח: עמודות חדשות עם ברירות מחדל / nullable.

ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingFollowupEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingFollowupDelayMin" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "Task" ADD COLUMN "meetingFollowupAt" TIMESTAMP(3);
