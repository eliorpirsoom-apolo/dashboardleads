-- תאריך תפוגת מנוי Green API (וואטסאפ) — להתראה יזומה 14 יום לפני הסיום. אידמפוטנטי.
ALTER TABLE "AiAgentConfig" ADD COLUMN IF NOT EXISTS "greenApiExpiresOn" TEXT;
