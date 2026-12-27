import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";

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

// ברירות מחדל כשעוד אין רשומה לבוט (הבוט כבוי וביבש).
const DEFAULTS = {
  enabled: false,
  dryRun: true,
  channel: "greenapi",
  senderPhone: "",
  openerTemplateName: "",
  systemPromptExtra: "",
  repName: "",
  developerName: "",
  assetType: "",
  apartmentsCount: null as number | null,
  balconySqm: null as number | null,
  occupancy: "",
  area: "",
  parking: null as number | null,
  quietStartHour: 8,
  quietEndHour: 21,
  maxMessagesPerConversation: 20,
  maxMessagesPerDay: 6,
  handoffMarketerPhone: "",
};

// GET — הגדרת בוט המכירות של הפרויקט. מנהל בלבד. אין כאן סודות
// (טוקני InforU חיים ב-env של Vercel, לא במסד).
export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const row = await prisma.projectSalesBot.findUnique({ where: { projectId: project.id } });
  return NextResponse.json({
    config: row
      ? {
          enabled: row.enabled,
          dryRun: row.dryRun,
          channel: row.channel,
          senderPhone: row.senderPhone || "",
          openerTemplateName: row.openerTemplateName || "",
          systemPromptExtra: row.systemPromptExtra || "",
          repName: row.repName || "",
          developerName: row.developerName || "",
          assetType: row.assetType || "",
          apartmentsCount: row.apartmentsCount,
          balconySqm: row.balconySqm,
          occupancy: row.occupancy || "",
          area: row.area || "",
          parking: row.parking,
          quietStartHour: row.quietStartHour,
          quietEndHour: row.quietEndHour,
          maxMessagesPerConversation: row.maxMessagesPerConversation,
          maxMessagesPerDay: row.maxMessagesPerDay,
          handoffMarketerPhone: row.handoffMarketerPhone || "",
        }
      : DEFAULTS,
  });
});

const PatchBody = z.object({
  enabled: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  channel: z.enum(["greenapi", "meta", "inforu"]).optional(),
  senderPhone: z.string().max(40).nullable().optional(),
  openerTemplateName: z.string().max(120).nullable().optional(),
  systemPromptExtra: z.string().max(4000).nullable().optional(),
  repName: z.string().max(60).nullable().optional(),
  developerName: z.string().max(120).nullable().optional(),
  assetType: z.string().max(60).nullable().optional(),
  apartmentsCount: z.number().int().min(0).max(100000).nullable().optional(),
  balconySqm: z.number().min(0).max(100000).nullable().optional(),
  occupancy: z.string().max(200).nullable().optional(),
  area: z.string().max(200).nullable().optional(),
  parking: z.number().int().min(0).max(100000).nullable().optional(),
  quietStartHour: z.number().int().min(0).max(23).optional(),
  quietEndHour: z.number().int().min(0).max(23).optional(),
  maxMessagesPerConversation: z.number().int().min(1).max(200).optional(),
  maxMessagesPerDay: z.number().int().min(1).max(100).optional(),
  handoffMarketerPhone: z.string().max(40).nullable().optional(),
});

function cleanStr(v: string | null | undefined): string | null | undefined {
  if (v === undefined) return undefined;
  return v?.trim() || null;
}

// PATCH — שמירת הגדרות הבוט. מנהל בלבד. upsert (יוצר רשומה אם אין).
export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const b = PatchBody.parse(await readJson(req));

  const data: Record<string, unknown> = {};
  if (b.enabled !== undefined) data.enabled = b.enabled;
  if (b.dryRun !== undefined) data.dryRun = b.dryRun;
  if (b.channel !== undefined) data.channel = b.channel;
  if (b.senderPhone !== undefined) data.senderPhone = cleanStr(b.senderPhone);
  if (b.openerTemplateName !== undefined) data.openerTemplateName = cleanStr(b.openerTemplateName);
  if (b.systemPromptExtra !== undefined) data.systemPromptExtra = cleanStr(b.systemPromptExtra);
  if (b.repName !== undefined) data.repName = cleanStr(b.repName);
  if (b.developerName !== undefined) data.developerName = cleanStr(b.developerName);
  if (b.assetType !== undefined) data.assetType = cleanStr(b.assetType);
  if (b.apartmentsCount !== undefined) data.apartmentsCount = b.apartmentsCount;
  if (b.balconySqm !== undefined) data.balconySqm = b.balconySqm;
  if (b.occupancy !== undefined) data.occupancy = cleanStr(b.occupancy);
  if (b.area !== undefined) data.area = cleanStr(b.area);
  if (b.parking !== undefined) data.parking = b.parking;
  if (b.quietStartHour !== undefined) data.quietStartHour = b.quietStartHour;
  if (b.quietEndHour !== undefined) data.quietEndHour = b.quietEndHour;
  if (b.maxMessagesPerConversation !== undefined) data.maxMessagesPerConversation = b.maxMessagesPerConversation;
  if (b.maxMessagesPerDay !== undefined) data.maxMessagesPerDay = b.maxMessagesPerDay;
  if (b.handoffMarketerPhone !== undefined) data.handoffMarketerPhone = cleanStr(b.handoffMarketerPhone);

  await prisma.projectSalesBot.upsert({
    where: { projectId: project.id },
    create: { projectId: project.id, ...data },
    update: data,
  });
  return NextResponse.json({ ok: true });
});
