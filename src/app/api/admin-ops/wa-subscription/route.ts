import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { getTaskAgentConfig } from "@/lib/taskAgent";
import { greenApiDaysLeft } from "@/lib/greenApiSub";

export const dynamic = "force-dynamic";

// GET /api/admin-ops/wa-subscription — תאריך תפוגת מנוי Green API + ימים שנותרו (מנהל).
export const GET = handle(async () => {
  await requireManager();
  const cfg = await getTaskAgentConfig();
  const expiresOn = cfg.greenApiExpiresOn ?? null;
  return NextResponse.json({ expiresOn, daysLeft: greenApiDaysLeft(expiresOn) });
});

const Body = z.object({
  // null מנקה את התאריך; אחרת YYYY-MM-DD.
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "תאריך לא תקין (YYYY-MM-DD)").nullable(),
});

// PATCH /api/admin-ops/wa-subscription — עדכון תאריך התפוגה בכל חידוש מנוי (מנהל).
export const PATCH = handle(async (req) => {
  await requireManager();
  const b = Body.parse(await readJson(req));
  const cur = await getTaskAgentConfig();
  await prisma.aiAgentConfig.update({ where: { id: cur.id }, data: { greenApiExpiresOn: b.expiresOn } });
  return NextResponse.json({ ok: true, expiresOn: b.expiresOn, daysLeft: greenApiDaysLeft(b.expiresOn) });
});
