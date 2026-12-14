import { NextResponse } from "next/server";
import { whatsappConfigured, drainWhatsappQueue } from "@/lib/whatsapp";
import { touchCronHeartbeat } from "@/lib/health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// ---------------------------------------------------------------------------
// Fallback קליטת וואטסאפ — מנקז את תור ההתראות של Green API כל 5 דק'.
// ה-webhook נשאר הנתיב הראשי; זה תופס הודעות שה-webhook לא הצליח למסור
// (נתקע/נפל) כך שכלום לא הולך לאיבוד. dedup לפי idMessage מונע כפילות.
// כיבוי: WA_POLL=off. אבטחה: Bearer CRON_SECRET (כמו שאר הקרונים).
// ---------------------------------------------------------------------------

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (process.env.WA_POLL === "off") {
    return NextResponse.json({ skipped: "disabled" });
  }
  if (!whatsappConfigured()) {
    return NextResponse.json({ skipped: "wa-not-configured" });
  }

  let drained = 0;
  let stored = 0;
  let error: string | null = null;
  try {
    // תקרה של 100 לריצה — מסתיים בנוחות בתוך maxDuration; גיבוי גדול מתנקז
    // על פני מחזורי 5 הדקות הבאים (אידמפוטנטי, dedup לפי idMessage).
    const r = await drainWhatsappQueue(100);
    drained = r.drained;
    stored = r.stored;
  } catch (e: any) {
    error = String(e?.message || e).slice(0, 200);
    console.error("[wa-poll]", e);
  }

  // דופק נרשם תמיד — "הקרון רץ" זה נתון נפרד מ"Green API תקין" (בודק checkGreenApi).
  // כך תקלת מנוי/מופע לא מפעילה גם התראת "קרון לא רץ" כפולה על אותו שורש.
  await touchCronHeartbeat("wa-poll", error ? `שגיאת Green API: ${error}` : undefined);

  return NextResponse.json({ ok: !error, drained, stored, error });
}
