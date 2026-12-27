-- לוג אבחון קליטת וואטסאפ: רשומה לכל הודעה נכנסת (incomingMessageReceived),
-- עם המסלול שאליו נותבה (reason), לצפייה בדף האדמין — בלי Vercel Logs.
-- תוספתי ובטוח: טבלה חדשה בלבד, בלי נגיעה בקיים.

CREATE TABLE "WhatsappInboundLog" (
    "id" TEXT NOT NULL,
    "chatId" TEXT,
    "phone" TEXT,
    "senderName" TEXT,
    "typeMessage" TEXT,
    "bodyPreview" TEXT,
    "instanceId" TEXT,
    "reason" TEXT,
    "stored" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WhatsappInboundLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WhatsappInboundLog_createdAt_idx" ON "WhatsappInboundLog"("createdAt");

CREATE INDEX "WhatsappInboundLog_phone_createdAt_idx" ON "WhatsappInboundLog"("phone", "createdAt");
