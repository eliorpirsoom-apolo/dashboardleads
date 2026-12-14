import { NextResponse } from "next/server";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { whatsappConfigured, receiveNotification, drainWhatsappQueue } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ---------------------------------------------------------------------------
// תור ההתראות של Green API. כשדחיפת ה-webhooks נתקעת אצלם, ההודעות מחכות
// בתור (עד 24 שעות). GET מציץ בראש התור בלי למחוק; POST מנקז: מושך כל
// התראה, מזרים אותה דרך אותו עיבוד של ה-webhook (כלום לא הולך לאיבוד),
// ומוחק מהתור — עד שהתור ריק. הלוגיקה חיה ב-@/lib/whatsapp (משותפת עם
// הקרון /api/cron/wa-poll שמנקז את אותו תור כל 5 דק').
// ---------------------------------------------------------------------------

// GET — הצצה לא-הרסנית בראש התור (ההתראה נשארת בתור).
export const GET = handle(async () => {
  await requireManager();
  if (!whatsappConfigured()) throw new ApiError(400, "וואטסאפ אינו מוגדר");
  const head = await receiveNotification();
  if (!head) return NextResponse.json({ queueEmpty: true });
  const b = head.body || {};
  return NextResponse.json({
    queueEmpty: false,
    head: {
      type: b.typeWebhook ?? null,
      timestamp: b.timestamp ? new Date(b.timestamp * 1000).toISOString() : null,
      chat: b.senderData?.chatId ?? null,
      msgType: b.messageData?.typeMessage ?? null,
    },
  });
});

// POST {max?} — ניקוז התור: עיבוד כל התראה דרך ingestInboundWhatsapp ומחיקה.
export const POST = handle(async (req) => {
  await requireManager();
  if (!whatsappConfigured()) throw new ApiError(400, "וואטסאפ אינו מוגדר");
  const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
  const max = Number((body as any)?.max) || 100;
  const { drained, stored, results } = await drainWhatsappQueue(max);
  return NextResponse.json({ drained, stored, results });
});
