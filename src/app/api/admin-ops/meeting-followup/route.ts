import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { getTaskAgentConfig } from "@/lib/taskAgent";

export const dynamic = "force-dynamic";

// GET /api/admin-ops/meeting-followup — הגדרות פולו-אפ אחרי פגישה.
export const GET = handle(async () => {
  await requireManager();
  const cfg = await getTaskAgentConfig();
  return NextResponse.json({
    config: {
      meetingFollowupEnabled: cfg.meetingFollowupEnabled,
      meetingFollowupDelayMin: cfg.meetingFollowupDelayMin,
    },
  });
});

const Update = z.object({
  meetingFollowupEnabled: z.boolean().optional(),
  meetingFollowupDelayMin: z.number().int().min(0).max(1440).optional(),
});

// PATCH /api/admin-ops/meeting-followup — עדכון הגדרות (מנהל בלבד).
export const PATCH = handle(async (req) => {
  await requireManager();
  const b = Update.parse(await readJson(req));
  const cur = await getTaskAgentConfig();
  await prisma.aiAgentConfig.update({ where: { id: cur.id }, data: b });
  return NextResponse.json({ ok: true });
});
