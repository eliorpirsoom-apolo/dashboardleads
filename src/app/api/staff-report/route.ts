import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { prisma } from "@/lib/prisma";
import { sendMessage } from "@/lib/messaging";

// ---------------------------------------------------------------------------
// 📋 POST /api/staff-report — דוח משימות מ-Claude → וואטסאפ לאיש צוות אחד.
// הנמען קבוע ב-STAFF_REPORT_PHONE ולא מגיע מהבקשה, כך שהמפתח לא מאפשר לשלוח
// לאף מספר אחר. כבוי (404) עד שמוגדרים שני משתני הסביבה.
// Authorization: Bearer STAFF_REPORT_SECRET · body: { "text": "..." }
// ---------------------------------------------------------------------------

export const dynamic = "force-dynamic";

const SUBJECT = "דוח משימות מ-Claude";
const MAX_CHARS = 4000;
const GAP_MIN = 10; // הגנה מהצפה ומשליחה כפולה

const sha = (s: string) => createHash("sha256").update(s).digest();

export async function POST(req: Request) {
  const secret = process.env.STAFF_REPORT_SECRET;
  const to = process.env.STAFF_REPORT_PHONE;
  if (!secret || !to) return NextResponse.json({ error: "not configured" }, { status: 404 });

  const header = req.headers.get("authorization") ?? "";
  if (!timingSafeEqual(sha(header), sha(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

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
