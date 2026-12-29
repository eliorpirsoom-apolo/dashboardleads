-- נוסח חופשי להודעות הפגישה לליד (אישור/ביטול). null = נוסח ברירת המחדל בקוד.
ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingConfirmTemplate" TEXT;
ALTER TABLE "AiAgentConfig" ADD COLUMN "meetingCancelTemplate" TEXT;
