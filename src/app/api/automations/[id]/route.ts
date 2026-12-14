import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, scopeClientId, readJson, ApiError } from "@/lib/api";
import { assertNotAgent } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const UpdateAutomation = z.object({
  name: z.string().min(1).max(120).optional(),
  trigger: z.enum(["lead_created", "status_changed"]).optional(),
  statusId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  template: z.string().min(1).max(2000).optional(),
  channel: z.enum(["email", "sms", "whatsapp"]).optional(),
  recipientType: z
    .enum(["client_users", "agents", "assignee", "custom", "lead"])
    .optional(),
  customRecipients: z.array(z.string().min(1)).max(20).optional(),
  leadKind: z.enum(["call", "form"]).nullable().optional(),
  mediaKey: z.string().max(400).nullable().optional(),
  mediaName: z.string().max(200).nullable().optional(),
  mediaMime: z.string().max(100).nullable().optional(),
  cooldownHours: z.number().int().min(1).max(720).nullable().optional(),
  active: z.boolean().optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireUser();
  assertNotAgent(user);
  const existing = await prisma.automation.findUnique({ where: { id: params.id } });
  if (!existing) throw new ApiError(404, "אוטומציה לא נמצאה");
  scopeClientId(user, existing.clientId);

  const body = UpdateAutomation.parse(await readJson(req));

  // בניית העדכון שדה-אחר-שדה: תומך גם בעדכון חלקי (מתג הפעלה/כיבוי) וגם
  // בעריכה מלאה מהמודאל — בלי לדרוס שדות שלא נשלחו.
  const data: Record<string, unknown> = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.template !== undefined) data.template = body.template;
  if (body.channel !== undefined) data.channel = body.channel;
  if (body.recipientType !== undefined) data.recipientType = body.recipientType;
  if (body.active !== undefined) data.active = body.active;
  if (body.cooldownHours !== undefined) data.cooldownHours = body.cooldownHours;
  if (body.mediaKey !== undefined) data.mediaKey = body.mediaKey;
  if (body.mediaName !== undefined) data.mediaName = body.mediaName;
  if (body.mediaMime !== undefined) data.mediaMime = body.mediaMime;
  if (body.customRecipients !== undefined) {
    data.customRecipients = JSON.stringify(body.customRecipients);
  }
  if (body.projectId !== undefined) {
    if (body.projectId) {
      const pr = await prisma.project.findUnique({ where: { id: body.projectId } });
      if (!pr || pr.clientId !== existing.clientId) {
        throw new ApiError(400, "פרויקט לא תקין");
      }
    }
    data.projectId = body.projectId;
  }

  // טריגר: כשמשנים אותו מיישרים את השדות התלויים (סטטוס / סוג ליד) בדיוק כמו
  // ביצירה. בעדכון חלקי בלי טריגר — לא נוגעים בהם.
  if (body.trigger !== undefined) {
    data.trigger = body.trigger;
    if (body.trigger === "status_changed") {
      const statusId = body.statusId ?? existing.statusId;
      if (!statusId) throw new ApiError(400, "בחרו סטטוס שמפעיל את האוטומציה");
      const st = await prisma.leadStatus.findUnique({ where: { id: statusId } });
      if (!st || st.clientId !== existing.clientId) {
        throw new ApiError(400, "סטטוס לא תקין");
      }
      data.statusId = statusId;
      data.leadKind = null;
    } else {
      data.statusId = null;
      data.leadKind = body.leadKind ?? null;
    }
  } else {
    if (body.statusId !== undefined) data.statusId = body.statusId;
    if (body.leadKind !== undefined) data.leadKind = body.leadKind;
  }

  // מדיה: רק בערוץ וואטסאפ, ורק קובץ מתיקיית הלקוח (כמו ביצירה).
  if (body.mediaKey) {
    const channel = body.channel ?? existing.channel;
    if (channel !== "whatsapp") {
      throw new ApiError(400, "צירוף מדיה נתמך רק בערוץ וואטסאפ");
    }
    if (!body.mediaKey.includes(existing.clientId)) {
      throw new ApiError(403, "קובץ מדיה לא מורשה");
    }
  }

  const automation = await prisma.automation.update({
    where: { id: params.id },
    data,
  });
  return NextResponse.json({ automation });
});

export const DELETE = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireUser();
  assertNotAgent(user);
  const existing = await prisma.automation.findUnique({ where: { id: params.id } });
  if (!existing) throw new ApiError(404, "אוטומציה לא נמצאה");
  scopeClientId(user, existing.clientId);
  await prisma.automation.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
});
