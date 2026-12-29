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
      meetingConfirmTemplate: cfg.meetingConfirmTemplate ?? "",
      meetingCancelTemplate: cfg.meetingCancelTemplate ?? "",
    },
  });
});

const Update = z.object({
  meetingLeadFlowEnabled: z.boolean().optional(),
  meetingLeadDayBeforeHour: z.number().int().min(0).max(23).optional(),
  meetingLeadDayOfHour: z.number().int().min(0).max(23).optional(),
  meetingConfirmTemplate: z.string().max(2000).optional(),
  meetingCancelTemplate: z.string().max(2000).optional(),
});

// PATCH /api/admin-ops/meeting-lead-flow — עדכון הגדרות (מנהל בלבד).
export const PATCH = handle(async (req) => {
  await requireManager();
  const b = Update.parse(await readJson(req));
  const cur = await getTaskAgentConfig();
  // טקסט ריק → null (חזרה לנוסח ברירת המחדל הקבוע בקוד).
  const data: Record<string, unknown> = { ...b };
  if (b.meetingConfirmTemplate !== undefined) data.meetingConfirmTemplate = b.meetingConfirmTemplate.trim() || null;
  if (b.meetingCancelTemplate !== undefined) data.meetingCancelTemplate = b.meetingCancelTemplate.trim() || null;
  await prisma.aiAgentConfig.update({ where: { id: cur.id }, data });
  return NextResponse.json({ ok: true });
});
