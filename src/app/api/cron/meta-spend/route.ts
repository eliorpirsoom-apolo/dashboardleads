import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { syncMetaDailySpend, getMetaSpendCreds, metaSpendEnabled } from "@/lib/integrations/meta";
import { touchCronHeartbeat, reportExternalIssue, resolveExternalIssue } from "@/lib/health";
import { ilDayStart, ilDateKey } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// ---------------------------------------------------------------------------
// שלב 2 — משיכת הוצאת מדיה יומית ממטא, פעם ביום בבוקר (לפני שהדוחות נשלחים).
// חלון 3 ימים שמסתיים אתמול — כדי לתפוס גם תיקוני-הוצאה (restatement) של מטא
// על הימים האחרונים; ה-upsert ב-recordDailySpend אידמפוטנטי. מדלג בזול אם אין
// טוקן גלובלי או שאין ללקוח adAccountId מוגדר. שגיאת API אמיתית → התראת בריאות.
// ---------------------------------------------------------------------------

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

const DAY = 24 * 60 * 60 * 1000;

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  await touchCronHeartbeat("meta-spend");
  if (!metaSpendEnabled()) return NextResponse.json({ skipped: "META_ADS_TOKEN not set" });

  // חלון [אתמול-2 .. אתמול] בשעון ישראל.
  const todayStart = ilDayStart(new Date());
  const untilKey = ilDateKey(new Date(todayStart.getTime() - 1));
  const sinceKey = ilDateKey(new Date(todayStart.getTime() - 3 * DAY));

  const integrations = await prisma.integration.findMany({
    where: { kind: "meta", NOT: { clientId: null } },
    select: { clientId: true, client: { select: { name: true } } },
  });

  const results: Record<string, unknown> = {};
  let synced = 0;
  for (const it of integrations) {
    if (!it.clientId) continue; // אינטגרציה גלובלית ללא לקוח — לא רלוונטי להוצאות.
    const creds = await getMetaSpendCreds(it.clientId);
    if (!creds) continue; // אין adAccountId/טוקן ללקוח — לא מוגדר להוצאות.
    const name = it.client?.name ?? it.clientId;
    try {
      const r = await syncMetaDailySpend(it.clientId, sinceKey, untilKey);
      results[name] = r;
      synced++;
      await resolveExternalIssue(`ext:meta-spend:${it.clientId}`);
    } catch (err) {
      const message = String((err as Error)?.message ?? err).slice(0, 150);
      results[name] = { error: message };
      await reportExternalIssue(
        `ext:meta-spend:${it.clientId}`,
        `משיכת הוצאת מדיה ממטא נכשלה — ${name}`,
        message
      );
    }
    console.log(`[meta-spend] ${name}: ${JSON.stringify(results[name])}`);
  }

  return NextResponse.json({ window: { since: sinceKey, until: untilKey }, synced, results });
}
