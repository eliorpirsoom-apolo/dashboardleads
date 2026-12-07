import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, requireAdmin, readJson } from "@/lib/api";
import { syncMetaDailySpend } from "@/lib/integrations/meta";
import { ilDayStart, ilDateKey } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.object({
  clientId: z.string().min(1),
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  days: z.number().int().min(1).max(90).optional(),
});

const DAY = 24 * 60 * 60 * 1000;

// POST /api/admin-ops/meta-spend — משיכת הוצאת מדיה יומית ידנית (בדיקה/גיבוי).
// ברירת מחדל: 7 הימים האחרונים עד אתמול. מנהל בלבד.
export const POST = handle(async (req) => {
  await requireAdmin();
  const b = Body.parse(await readJson(req));
  const todayStart = ilDayStart(new Date());
  const until = b.until ?? ilDateKey(new Date(todayStart.getTime() - 1));
  const since = b.since ?? ilDateKey(new Date(todayStart.getTime() - (b.days ?? 7) * DAY));
  const r = await syncMetaDailySpend(b.clientId, since, until);
  return NextResponse.json({ ok: true, since, until, ...r });
});
