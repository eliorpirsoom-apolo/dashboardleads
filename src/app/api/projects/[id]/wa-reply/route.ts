import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { sendWhatsappRaw } from "@/lib/whatsapp";
import { resolveWaInstance, clientWaCreds, getInstanceSettings, applyStandardWebhook, putWaInstance, disconnectWaInstance, NO_ANSWER_STATUS_NAME } from "@/lib/wa/instances";
import { renderTemplate } from "@/lib/messaging";
import { DEFAULT_NO_ANSWER_TEXT } from "@/lib/leadAlerts";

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

// GET — הגדרת המענה האוטומטי + סטטוס מופע הוואטסאפ של הפרויקט. מנהל בלבד.
// לא מחזיר את ה-apiToken (סוד) — רק את ה-idInstance והסטטוס.
export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const row = await prisma.projectWhatsapp.findUnique({ where: { projectId: project.id } });
  const clientHasInstance = Boolean(await clientWaCreds(project.clientId));
  // אותו תנאי בדיוק כמו בכפתור ״אין מענה״ (leads/[id]/quick): אם ללקוח יש את הסטטוס האוטומטי —
  // הכפתור מעביר סטטוס והאוטומציה שולחת, והמתג/נוסח של הכרטיס אינם בשימוש.
  const noAnswerStatus = await prisma.leadStatus.findUnique({
    where: { clientId_name: { clientId: project.clientId, name: NO_ANSWER_STATUS_NAME } },
    select: { id: true },
  });
  return NextResponse.json({
    config: {
      waInstanceId: row?.waInstanceId || "",
      waStatus: row?.waStatus || "disconnected",
      waLastError: row?.waLastError || null,
      noAnswerEnabled: row?.noAnswerEnabled ?? false,
      noAnswerText: row?.noAnswerText || "",
      meetingDigestPhone: row?.meetingDigestPhone || "",
    },
    defaultText: DEFAULT_NO_ANSWER_TEXT,
    clientHasInstance,
    noAnswerViaAutomation: Boolean(noAnswerStatus),
  });
});

const PatchBody = z.object({
  noAnswerEnabled: z.boolean().optional(),
  noAnswerText: z.string().max(2000).nullable().optional(),
  meetingDigestPhone: z.string().max(60).nullable().optional(),
});

// PATCH — שמירת הגדרת המענה האוטומטי (מתג + נוסח ההודעה). מנהל בלבד.
export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const b = PatchBody.parse(await readJson(req));
  const data: Record<string, unknown> = {};
  if (b.noAnswerEnabled !== undefined) data.noAnswerEnabled = b.noAnswerEnabled;
  if (b.noAnswerText !== undefined) data.noAnswerText = b.noAnswerText?.trim() || null;
  if (b.meetingDigestPhone !== undefined) data.meetingDigestPhone = b.meetingDigestPhone?.trim() || null;
  const row = await prisma.projectWhatsapp.upsert({
    where: { projectId: project.id },
    create: { projectId: project.id, ...data },
    update: data,
  });
  return NextResponse.json({
    ok: true,
    config: { noAnswerEnabled: row.noAnswerEnabled, noAnswerText: row.noAnswerText || "" },
  });
});

const PostBody = z.object({
  action: z.enum(["connect", "disconnect", "test"]),
  idInstance: z.string().max(60).optional(),
  apiToken: z.string().max(200).optional(),
  to: z.string().max(60).optional(),
});

// POST — פעולות על מופע הוואטסאפ של הפרויקט: חיבור / ניתוק / שליחת בדיקה. מנהל בלבד.
export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  await requireManager();
  const project = await loadProject(params.id);
  const b = PostBody.parse(await readJson(req));

  if (b.action === "connect") {
    const idInstance = (b.idInstance || "").trim();
    const apiToken = (b.apiToken || "").trim();
    if (!idInstance || !apiToken) throw new ApiError(400, "חסרים idInstance או apiToken");
    // אימות הפרטים מול Green API (היגיון משותף ב-lib/wa/instances).
    const settings = await getInstanceSettings(idInstance, apiToken);
    if (!settings) {
      await prisma.projectWhatsapp.upsert({
        where: { projectId: project.id },
        create: { projectId: project.id, waStatus: "disconnected", waLastError: "Green API לא נגיש / פרטים שגויים" },
        update: { waStatus: "disconnected", waLastError: "Green API לא נגיש / פרטים שגויים" },
      });
      throw new ApiError(400, "פרטי החיבור לא תקינים — בדקו idInstance/apiToken");
    }
    // כיוון ה-webhook הנכנס אל המערכת — כדי שתשובות הלידים ייקלטו (לפי מספר הטלפון).
    await applyStandardWebhook(idInstance, apiToken);
    const row = await prisma.projectWhatsapp.upsert({
      where: { projectId: project.id },
      create: { projectId: project.id, waInstanceId: idInstance, waApiToken: apiToken, waStatus: "connected" },
      update: { waInstanceId: idInstance, waApiToken: apiToken, waStatus: "connected", waLastError: null },
    });
    // כתיבה למרשם המרכזי (מקור האמת החדש) — לצד הכתיבה ל-ProjectWhatsapp.
    await putWaInstance({ scope: "project", projectId: project.id, idInstance, apiToken });
    return NextResponse.json({ ok: true, waStatus: row.waStatus, waInstanceId: row.waInstanceId });
  }

  if (b.action === "disconnect") {
    await prisma.projectWhatsapp.upsert({
      where: { projectId: project.id },
      create: { projectId: project.id, waStatus: "disconnected" },
      update: { waInstanceId: null, waApiToken: null, waStatus: "disconnected", waLastError: null },
    });
    await disconnectWaInstance({ projectId: project.id });
    return NextResponse.json({ ok: true, waStatus: "disconnected" });
  }

  // action === "test" — שליחת הודעת בדיקה בנוסח המוגדר, למספר שהוזן.
  const to = (b.to || "").trim();
  if (!to) throw new ApiError(400, "חסר מספר לבדיקה");
  const creds = await resolveWaInstance({ projectId: project.id, clientId: project.clientId });
  if (!creds) throw new ApiError(400, "אין מופע וואטסאפ מחובר לפרויקט (ולא ללקוח) — חברו מופע קודם");
  const row = await prisma.projectWhatsapp.findUnique({
    where: { projectId: project.id },
    select: { noAnswerText: true },
  });
  const template = row?.noAnswerText?.trim() || DEFAULT_NO_ANSWER_TEXT;
  const body = renderTemplate(template, { name: "בדיקה", project: project.name });
  const r = await sendWhatsappRaw(to, body, creds);
  if (!r.ok) throw new ApiError(502, r.error || "השליחה נכשלה");
  return NextResponse.json({ ok: true, sent: true });
});
