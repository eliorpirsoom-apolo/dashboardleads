import { NextResponse } from "next/server";
import { parseInboundPayload } from "@/lib/salesBot/inbound";
import { maybeHandleSalesBot } from "@/lib/salesBot/orchestrate";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET /api/webhooks/inforu — handshake אפשרי של InforU/מטא (אימות webhook).
// אם מגיע פרמטר אתגר — מחזירים אותו; אחרת 200 ריק. אין עיבוד.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const challenge =
    url.searchParams.get("hub.challenge") ||
    url.searchParams.get("challenge") ||
    url.searchParams.get("Challenge");
  if (challenge) return new NextResponse(challenge, { status: 200 });
  return NextResponse.json({ ok: true });
}

// POST /api/webhooks/inforu — קליטת הודעה נכנסת מ-InforU.
// שלב גילוי: עדיין איננו יודעים את הסכמה המדויקת של InforU, לכן המטרה
// היחידה כרגע היא *לתעד את הגוף הגולמי* ל-Vercel Logs. מכאן נלמד את שמות
// השדות האמיתיים מההודעה הראשונה, ואז נחבר את התזמור (dry-run).
//
// הערות בטיחות: שום שליחה, שום כתיבה ל-DB בשלב זה. תמיד מחזיר 200 כדי
// ש-InforU לא ינסה שוב אינסופית. אבטחת טוקן אופציונלית (INFORU_WEBHOOK_TOKEN)
// — נאכפת רק לעיבוד עתידי, לא חוסמת את התיעוד.
export async function POST(req: Request) {
  const rawText = await req.text();
  const contentType = req.headers.get("content-type") || "";

  // 1) תיעוד גולמי — הלב של שלב הגילוי. נצפה ב-Vercel Logs תחת התג הזה.
  console.log(
    "[inforu:inbound:raw]",
    JSON.stringify({ contentType, len: rawText.length, body: rawText.slice(0, 4000) })
  );

  // 2) ניסיון פענוח (JSON או form) — best-effort, לא זורק.
  let parsed: unknown = rawText;
  try {
    if (contentType.includes("application/json")) {
      parsed = JSON.parse(rawText);
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      parsed = Object.fromEntries(new URLSearchParams(rawText));
    } else {
      // ננסה JSON בכל מקרה; אם נכשל, נשאיר כטקסט.
      try {
        parsed = JSON.parse(rawText);
      } catch {
        /* נשאר טקסט גולמי */
      }
    }
  } catch {
    /* נשאר טקסט גולמי */
  }

  // 3) נרמול best-effort — לראות אילו שדות כבר נתפסו ואילו חסרים.
  const normalized = parseInboundPayload(parsed);
  console.log("[inforu:inbound:normalized]", JSON.stringify(normalized));

  // תזמור הבוט (dry-run). מגודר: רץ רק אם יש ליד תואם ובוט דלוק לפרויקט;
  // אחרת חוזר מיד בלי לעשות דבר. לא שולח, לא זורק (עוטף שגיאות בפנים).
  const result = await maybeHandleSalesBot(normalized);

  // מחזירים גם את מה שזוהה — נוח לבדיקה ידנית (אין כאן סוד; זה מה שנשלח אלינו).
  // ה-raw מושמט מהתשובה כדי לא להחזיר אותו במלואו.
  const { raw: _raw, ...recognized } = normalized;
  return NextResponse.json({ ok: true, recognized, bot: result });
}
