-- דוח תקופתי מורחב: צירוף רשימת הלידים (שם/טלפון/סטטוס) להודעת הסיכום.
ALTER TABLE "ProjectReport" ADD COLUMN IF NOT EXISTS "includeLeadList" BOOLEAN NOT NULL DEFAULT false;
