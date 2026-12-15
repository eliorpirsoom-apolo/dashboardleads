import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { listWhatsappGroups } from "@/lib/whatsapp";
import { sendProjectReportNow } from "@/lib/projectReport";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

async function loadProject(id: string) {
  const project = await prisma.project.findUnique({
    where: { id },
    select: { id: true, clientId: true, name: true },
  });
  if (!project) throw new ApiError(404, "פרויקט לא נמצא");
  return project;
}

// GET — הגדרת הדוח + סטטוסי הלידים (לבחירת סטטוס "פגישה") + קבוצות וואטסאפ. מנהל.
export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const [report, statuses, groups] = await Promise.all([
    prisma.projectReport.findUnique({ where: { projectId: project.id } }),
    prisma.leadStatus.findMany({
      where: { clientId: project.clientId },
      orderBy: { order: "asc" },
      select: { id: true, name: true, systemKind: true },
    }),
    listWhatsappGroups().catch(() => []),
  ]);
  return NextResponse.json({
    report:
      report ?? { frequency: "off", recipient: null, meetingStatusId: null, offerStatusId: null, sendHour: 8, weekday: 0, includeLeadList: false, lastSentOn: null },
    statuses,
    groups,
  });
});

const Body = z.object({
  frequency: z.enum(["off", "daily", "weekly"]).optional(),
  recipient: z.string().max(100).nullable().optional(),
  meetingStatusId: z.string().nullable().optional(),
  offerStatusId: z.string().nullable().optional(),
  sendHour: z.number().int().min(0).max(23).optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  includeLeadList: z.boolean().optional(),
});

// PATCH — שמירת הגדרת הדוח (upsert). מנהל.
export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const b = Body.parse(await readJson(req));
  const data: Record<string, unknown> = {};
  if (b.frequency !== undefined) data.frequency = b.frequency;
  if (b.recipient !== undefined) data.recipient = b.recipient?.trim() || null;
  if (b.meetingStatusId !== undefined) data.meetingStatusId = b.meetingStatusId || null;
  if (b.offerStatusId !== undefined) data.offerStatusId = b.offerStatusId || null;
  if (b.sendHour !== undefined) data.sendHour = b.sendHour;
  if (b.weekday !== undefined) data.weekday = b.weekday;
  if (b.includeLeadList !== undefined) data.includeLeadList = b.includeLeadList;
  const report = await prisma.projectReport.upsert({
    where: { projectId: project.id },
    create: { projectId: project.id, ...data },
    update: data,
  });
  return NextResponse.json({ ok: true, report });
});

// POST — שליחה מיידית לבדיקה (לפי ההגדרה השמורה). מנהל.
export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const r = await sendProjectReportNow(project.id);
  return NextResponse.json(r);
});
