import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { getTaskAgentConfig } from "@/lib/taskAgent";

export const dynamic = "force-dynamic";

// GET /api/admin-ops/meeting-lead-flow — הגדרות פלואו פגישה עם ליד.
export const GET = handle(async () => {
  await requireManager();
  const cfg = await getTaskAgentConfig();
  return NextResponse.json({
    config: {
      meetingLeadFlowEnabled: cfg.meetingLeadFlowEnabled,
      meetingLeadDayBeforeHour: cfg.meetingLeadDayBeforeHour,
      meetingLeadDayOfHour: cfg.meetingLeadDayOfHour,
    },
  });
});

const Update = z.object({
  meetingLeadFlowEnabled: z.boolean().optional(),
  meetingLeadDayBeforeHour: z.number().int().min(0).max(23).optional(),
  meetingLeadDayOfHour: z.number().int().min(0).max(23).optional(),
});

// PATCH /api/admin-ops/meeting-lead-flow — עדכון הגדרות (מנהל בלבד).
export const PATCH = handle(async (req) => {
  await requireManager();
  const b = Update.parse(await readJson(req));
  const cur = await getTaskAgentConfig();
  await prisma.aiAgentConfig.update({ where: { id: cur.id }, data: b });
  return NextResponse.json({ ok: true });
});
