-- קישור שיתוף ציבורי ללוח התוכן הסושיאלי של הלקוח (read-only, ללא התחברות).
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "socialShareToken" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "Client_socialShareToken_key" ON "Client"("socialShareToken");
