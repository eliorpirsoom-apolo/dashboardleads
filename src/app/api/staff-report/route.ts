import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { sendMessage } from "@/lib/messaging";
import { waIntl } from "@/lib/whatsapp";

// ---------------------------------------------------------------------------
// 📋 POST /api/staff-report — דוח משימות מ-Claude → וואטסאפ לאיש צוות אחד.
// הנמען קבוע ב-STAFF_REPORT_PHONE ולא מגיע מהבקשה, כך שהמפתח לא מאפשר לשלוח
// לאף מספר אחר. כבוי (404) עד שמוגדרים שני משתני הסביבה.
// Authorization: Bearer STAFF_REPORT_SECRET · body: { "text": "..." }
// GET מחזיר את התשובות של אותו מספר, כדי להכניס אותן לדוח הבא.
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

const SUBJECT = "דוח משימות מ-Claude";
const MAX_CHARS = 4000;
const GAP_MIN = 10; // הגנה מהצפה ומשליחה כפולה

const sha = (s: string) => createHash("sha256").update(s).digest();

// מחזיר את המספר הקבוע, או תשובת שגיאה אם כבוי / מפתח שגוי.
function authorize(req: Request): { phone: string } | { error: NextResponse } {
  const secret = process.env.STAFF_REPORT_SECRET;
  const phone = process.env.STAFF_REPORT_PHONE;
  if (!secret || !phone) return { error: NextResponse.json({ error: "not configured" }, { status: 404 }) };
  const header = req.headers.get("authorization") ?? "";
  if (!timingSafeEqual(sha(header), sha(`Bearer ${secret}`))) {
    return { error: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  }
  return { phone };
}

// GET ?since=ISO — התשובות שהגיעו למספר המשרד מאותו מספר קבוע בלבד (קריאה בלבד,
// מתוך יומן הקליטה הקיים: עד 200 תווים להודעה). עד 7 ימים אחורה.
export async function GET(req: Request) {
  const auth = authorize(req);
  if ("error" in auth) return auth.error;

  const since = new Date(new URL(req.url).searchParams.get("since") ?? "");
  if (Number.isNaN(since.getTime())) return NextResponse.json({ error: "since: ISO date" }, { status: 400 });
  const oldest = new Date(Date.now() - 7 * 24 * 60 * 60_000);

  const rows = await prisma.whatsappInboundLog.findMany({
    where: {
      phone: waIntl(auth.phone),
      instanceId: process.env.GREENAPI_ID_INSTANCE ?? "",
      createdAt: { gt: since > oldest ? since : oldest },
    },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { createdAt: true, typeMessage: true, bodyPreview: true, reason: true },
  });
  return NextResponse.json({ replies: rows });
}

export async function POST(req: Request) {
  const auth = authorize(req);
  if ("error" in auth) return auth.error;
  const to = auth.phone;

  const data = await req.json().catch(() => null);
  const text = typeof data?.text === "string" ? data.text.trim() : "";
  if (!text || text.length > MAX_CHARS) {
    return NextResponse.json({ error: `text: 1-${MAX_CHARS} chars` }, { status: 400 });
  }

  const recent = await prisma.message.findFirst({
    where: { to, subject: SUBJECT, status: { in: ["pending", "sent"] }, createdAt: { gte: new Date(Date.now() - GAP_MIN * 60_000) } },
    select: { id: true },
  });
  if (recent) return NextResponse.json({ error: "sent recently" }, { status: 429 });

  const res = await sendMessage({ channel: "whatsapp", to, subject: SUBJECT, body: text, kind: "reminder" });
  return NextResponse.json({ status: res.status }, { status: res.status === "sent" ? 200 : 502 });
}
