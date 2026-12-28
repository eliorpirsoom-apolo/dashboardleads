-- פלואו פגישה עם ליד: אישור וואטסאפ מיידי לליד בקביעת פגישה + תזכורות
-- אוטומטיות יום-לפני וביום-הפגישה. מתג + שעות ב-AiAgentConfig.
-- תוספתי ובטוח: עמודות חדשות עם ברירות מחדל.

ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingLeadFlowEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingLeadDayBeforeHour" INTEGER NOT NULL DEFAULT 18;
ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingLeadDayOfHour" INTEGER NOT NULL DEFAULT 9;
