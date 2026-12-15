-- מצב ניהול וואטסאפ ללקוח: "client" (ברירת מחדל) או "project".
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "whatsappMode" TEXT NOT NULL DEFAULT 'client';
