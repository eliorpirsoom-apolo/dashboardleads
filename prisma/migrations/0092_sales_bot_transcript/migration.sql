-- תמלול שיחת בוט המכירות: עמודת JSON אחת על LeadConversation
-- ([{ role, text, at, intent?, sent? }]). תוספתי בלבד.

ALTER TABLE "LeadConversation" ADD COLUMN IF NOT EXISTS "transcript" TEXT;
