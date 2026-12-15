import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// שכבת מופעי הוואטסאפ המרכזית (Green API).
//
// מקור אחד לשתי השאלות שכל פיצ'ר וואטסאפ שואל:
//   1. "מאיזה מופע לשלוח?"  → resolveWaInstance() לפי קדימות פרויקט→לקוח→סוכנות.
//   2. "איך מחברים מופע?"    → getInstanceSettings()/applyStandardWebhook() —
//      היגיון החיבור המשותף (אימות מול Green API + כיוון ה-webhook הנכנס).
//
// כרגע (שלב 0) הקריאות מגיעות מהמקורות הקיימים: ProjectWhatsapp (פר-פרויקט),
// Integration kind="whatsapp" (פר-לקוח), ומשתני הסביבה (הסוכנות). בשלב הבא
// נאחד למרשם WhatsappInstance יחיד — הקוראים כאן יישארו אותם קוראים.
// ---------------------------------------------------------------------------

export type WaScope = "agency" | "client" | "project";

export interface WaCreds {
  id: string;
  token: string;
}

function gaBase(): string {
  return (process.env.GREENAPI_API_URL || "https://api.green-api.com").replace(/\/$/, "");
}

function appUrl(): string {
  return process.env.APP_BASE_URL || "https://dashboard-leads-apollo13.vercel.app";
}

// --- פענוח פרטי חיבור (credentials) ----------------------------------------

// מופע הסוכנות (ברירת המחדל) — ממשתני הסביבה.
export function agencyWaCreds(): WaCreds | null {
  const id = process.env.GREENAPI_ID_INSTANCE;
  const token = process.env.GREENAPI_API_TOKEN;
  return id && token ? { id, token } : null;
}

// מופע וואטסאפ ייעודי של לקוח. מרשם מרכזי קודם; נפילה למקור הישן (Integration).
export async function clientWaCreds(clientId: string): Promise<WaCreds | null> {
  const inst = await prisma.whatsappInstance.findUnique({
    where: { clientId },
    select: { status: true, idInstance: true, apiToken: true },
  });
  if (inst && inst.status === "connected" && inst.idInstance && inst.apiToken) {
    return { id: inst.idInstance, token: inst.apiToken };
  }
  const row = await prisma.integration.findUnique({
    where: { clientId_kind: { clientId, kind: "whatsapp" } },
    select: { status: true, config: true },
  });
  if (!row || row.status !== "connected" || !row.config) return null;
  try {
    const cfg = JSON.parse(row.config);
    if (cfg.idInstance && cfg.apiToken) return { id: String(cfg.idInstance), token: String(cfg.apiToken) };
  } catch {
    /* config פגום — אין מופע לקוח */
  }
  return null;
}

// מופע וואטסאפ ייעודי של פרויקט. מרשם מרכזי קודם; נפילה למקור הישן (ProjectWhatsapp).
export async function projectWaCreds(projectId: string): Promise<WaCreds | null> {
  const inst = await prisma.whatsappInstance.findUnique({
    where: { projectId },
    select: { status: true, idInstance: true, apiToken: true },
  });
  if (inst && inst.status === "connected" && inst.idInstance && inst.apiToken) {
    return { id: inst.idInstance, token: inst.apiToken };
  }
  const row = await prisma.projectWhatsapp.findUnique({
    where: { projectId },
    select: { waStatus: true, waInstanceId: true, waApiToken: true },
  });
  if (!row || row.waStatus !== "connected" || !row.waInstanceId || !row.waApiToken) return null;
  return { id: String(row.waInstanceId), token: String(row.waApiToken) };
}

// ה-resolver המרכזי: פרויקט → לקוח → סוכנות (סוכנות רק אם allowAgency=true).
// הודעות ללידים נקראות עם allowAgency=false — אף פעם לא ממספר הסוכנות.
export async function resolveWaInstance(opts: {
  projectId?: string | null;
  clientId?: string | null;
  allowAgency?: boolean;
}): Promise<WaCreds | null> {
  if (opts.projectId) {
    const p = await projectWaCreds(opts.projectId);
    if (p) return p;
  }
  if (opts.clientId) {
    const c = await clientWaCreds(opts.clientId);
    if (c) return c;
  }
  if (opts.allowAgency) return agencyWaCreds();
  return null;
}

// --- חיבור מופע (היגיון משותף ל-3 נקודות החיבור) ----------------------------

// בלוק הגדרות ה-webhook הסטנדרטי — נכנס "yes", כל השאר "no". זהה בכל המופעים.
export function standardWebhookSettings(): Record<string, unknown> {
  return {
    webhookUrl: `${appUrl()}/api/webhooks/greenapi`,
    webhookUrlToken: process.env.GREENAPI_WEBHOOK_TOKEN,
    incomingWebhook: "yes",
    stateWebhook: "no",
    outgoingWebhook: "no",
    outgoingAPIMessageWebhook: "no",
    outgoingMessageWebhook: "no",
    pollMessageWebhook: "no",
  };
}

// אימות פרטי חיבור מול Green API (getSettings). מחזיר את ה-settings, או null
// אם המופע לא נגיש / הפרטים שגויים.
export async function getInstanceSettings(idInstance: string, apiToken: string): Promise<Record<string, any> | null> {
  const res = await fetch(`${gaBase()}/waInstance${idInstance}/getSettings/${apiToken}`).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json().catch(() => ({}));
}

// כיוון ה-webhook הנכנס של המופע אל המערכת (idempotent, best-effort). פועל רק
// אם מוגדר GREENAPI_WEBHOOK_TOKEN. אותן הגדרות בדיוק שהמופעים הקיימים משתמשים בהן.
export async function applyStandardWebhook(idInstance: string, apiToken: string): Promise<void> {
  if (!process.env.GREENAPI_WEBHOOK_TOKEN) return;
  await fetch(`${gaBase()}/waInstance${idInstance}/setSettings/${apiToken}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(standardWebhookSettings()),
  }).catch(() => {});
}

// --- מרשם המופעים (DB) ------------------------------------------------------

interface PutInstanceParams {
  scope: "client" | "project";
  clientId?: string | null;
  projectId?: string | null;
  idInstance: string;
  apiToken: string;
  label?: string | null;
  status?: string;
}

// כתיבה/עדכון של מופע במרשם (ללא קריאה ל-Green API). מפתח ייחודי לפי scope.
export async function putWaInstance(p: PutInstanceParams): Promise<void> {
  const data = {
    scope: p.scope,
    idInstance: p.idInstance,
    apiToken: p.apiToken,
    status: p.status ?? "connected",
    lastError: null as string | null,
    ...(p.label !== undefined ? { label: p.label?.trim() || null } : {}),
  };
  if (p.scope === "client") {
    if (!p.clientId) throw new Error("חסר מזהה לקוח");
    await prisma.whatsappInstance.upsert({
      where: { clientId: p.clientId },
      create: { ...data, clientId: p.clientId },
      update: data,
    });
  } else {
    if (!p.projectId) throw new Error("חסר מזהה פרויקט");
    await prisma.whatsappInstance.upsert({
      where: { projectId: p.projectId },
      create: { ...data, projectId: p.projectId },
      update: data,
    });
  }

  // חיבור מופע → מפרישים אוטומטית סטטוס "לא ענה" + אוטומציית וואטסאפ לליד.
  // idempotent, best-effort (לא חוסם את החיבור אם נכשל).
  if ((p.status ?? "connected") === "connected") {
    try {
      const clientId =
        p.scope === "client"
          ? p.clientId!
          : (
              await prisma.project.findUnique({
                where: { id: p.projectId! },
                select: { clientId: true },
              })
            )?.clientId ?? null;
      if (clientId) {
        await ensureNoAnswerAutomation(clientId, p.scope === "project" ? p.projectId! : null);
      }
    } catch (e) {
      console.error("[wa-ensure-noanswer]", e);
    }
  }
}

// שם הסטטוס הקבוע ש"לא ענה → וואטסאפ אוטומטי" נתלה עליו. ייחודי לפי clientId+name.
export const NO_ANSWER_STATUS_NAME = "לא ענה — נשלח וואטסאפ אוטומטי";

// תבנית ברירת המחדל להודעת הוואטסאפ לליד שלא ענה (ניתנת לעריכה בכרטיס האוטומציות).
const NO_ANSWER_DEFAULT_TEMPLATE =
  "שלום {{name}}, ניסינו להשיג אותך לגבי הפנייה שלך ולא הצלחנו 📞\nנשמח לחזור אליך — מתי נוח לך שנחזור?";

// הפרשה אוטומטית (idempotent): סטטוס קבוע + אוטומציית status_changed→whatsapp→lead.
// נקראת בעת חיבור מופע וואטסאפ. projectId=null => רמת הלקוח; אחרת פר-פרויקט.
async function ensureNoAnswerAutomation(clientId: string, projectId: string | null): Promise<void> {
  // סטטוס קבוע — לפי (clientId, name) הייחודי.
  let status = await prisma.leadStatus.findUnique({
    where: { clientId_name: { clientId, name: NO_ANSWER_STATUS_NAME } },
    select: { id: true },
  });
  if (!status) {
    // מיקום: שני בתור — מיד אחרי הסטטוס הראשון ("ליד חדש"), לא בסוף הרשימה.
    const existingStatuses = await prisma.leadStatus.findMany({
      where: { clientId },
      orderBy: { order: "asc" },
      select: { order: true },
    });
    const insertOrder =
      existingStatuses.length > 0 ? existingStatuses[0].order + 1 : 0;
    status = await prisma.$transaction(async (tx) => {
      // פינוי מקום: כל סטטוס במיקום היעד ומטה נדחף אחד קדימה.
      await tx.leadStatus.updateMany({
        where: { clientId, order: { gte: insertOrder } },
        data: { order: { increment: 1 } },
      });
      return tx.leadStatus.create({
        data: {
          clientId,
          name: NO_ANSWER_STATUS_NAME,
          color: "#f59e0b",
          order: insertOrder,
          systemKind: "in_progress",
        },
        select: { id: true },
      });
    });
  }

  // אוטומציית ברירת מחדל — רק אם עוד לא קיימת כזו לאותו היקף (idempotent).
  const existing = await prisma.automation.findFirst({
    where: {
      clientId,
      projectId,
      trigger: "status_changed",
      statusId: status.id,
      channel: "whatsapp",
      recipientType: "lead",
    },
    select: { id: true },
  });
  if (!existing) {
    await prisma.automation.create({
      data: {
        clientId,
        projectId,
        name: "מענה אוטומטי — לא ענה",
        trigger: "status_changed",
        statusId: status.id,
        channel: "whatsapp",
        recipientType: "lead",
        template: NO_ANSWER_DEFAULT_TEMPLATE,
        active: true,
      },
    });
  }
}

// חיבור מלא: אימות מול Green API + כיוון webhook + כתיבה למרשם. למסך החיבורים.
export async function connectWaInstance(p: {
  scope: "client" | "project";
  clientId?: string | null;
  projectId?: string | null;
  idInstance: string;
  apiToken: string;
  label?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  const idInstance = (p.idInstance || "").trim();
  const apiToken = (p.apiToken || "").trim();
  if (!idInstance || !apiToken) return { ok: false, error: "חסרים idInstance או apiToken" };
  if (p.scope === "client" && !p.clientId) return { ok: false, error: "חסר מזהה לקוח" };
  if (p.scope === "project" && !p.projectId) return { ok: false, error: "חסר מזהה פרויקט" };

  const settings = await getInstanceSettings(idInstance, apiToken);
  if (!settings) return { ok: false, error: "פרטי החיבור לא תקינים — בדקו idInstance/apiToken" };
  await applyStandardWebhook(idInstance, apiToken);
  await putWaInstance({ ...p, idInstance, apiToken, status: "connected" });
  return { ok: true };
}

// ניתוק מופע מהמרשם (מסיר את הרשומה; אין קריאה ל-Green API).
export async function disconnectWaInstance(where: { clientId?: string | null; projectId?: string | null }): Promise<void> {
  if (where.clientId) await prisma.whatsappInstance.deleteMany({ where: { clientId: where.clientId } });
  if (where.projectId) await prisma.whatsappInstance.deleteMany({ where: { projectId: where.projectId } });
}

// שיוך הודעה נכנסת למופע שקיבל אותה — מחזיר את הלקוח/הפרויקט של אותו מופע.
// לגיבוי כשזיהוי לפי מספר הטלפון נכשל, ולדעת מאיזה מופע להשיב (צ'אטבוט עתידי).
export async function resolveScopeByInstance(
  idInstance: string
): Promise<{ clientId: string | null; projectId: string | null } | null> {
  if (!idInstance) return null;
  const inst = await prisma.whatsappInstance.findFirst({
    where: { idInstance },
    select: { clientId: true, projectId: true, project: { select: { clientId: true } } },
  });
  if (!inst) return null;
  return { clientId: inst.clientId ?? inst.project?.clientId ?? null, projectId: inst.projectId ?? null };
}

// כל המופעים שצריך לנקז את התור שלהם: מספר הסוכנות + כל מופעי המרשם המחוברים
// (dedup לפי idInstance). משמש את מנקז-התור כדי שאף מופע לא יישאר עם תור תקוע.
export async function allPollableInstances(): Promise<WaCreds[]> {
  const out: WaCreds[] = [];
  const agency = agencyWaCreds();
  if (agency) out.push(agency);
  const regs = await prisma.whatsappInstance.findMany({
    where: { status: "connected" },
    select: { idInstance: true, apiToken: true },
  });
  for (const r of regs) {
    if (r.idInstance && r.apiToken) out.push({ id: String(r.idInstance), token: String(r.apiToken) });
  }
  const seen = new Set<string>();
  return out.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

// רשימת כל המופעים במרשם (ללא apiToken) — למסך החיבורים.
export async function listWaInstances() {
  const rows = await prisma.whatsappInstance.findMany({
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      scope: true,
      clientId: true,
      projectId: true,
      idInstance: true,
      status: true,
      label: true,
      phone: true,
      lastError: true,
      expiresOn: true,
      updatedAt: true,
      client: { select: { name: true } },
      project: { select: { name: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    clientId: r.clientId,
    projectId: r.projectId,
    idInstance: r.idInstance,
    status: r.status,
    label: r.label,
    phone: r.phone,
    lastError: r.lastError,
    expiresOn: r.expiresOn,
    updatedAt: r.updatedAt,
    name: r.project?.name || r.client?.name || null,
  }));
}
