// ---------------------------------------------------------------------------
// שליחת הודעות הבוט — מנתב ספק מתחלף (channel):
//   • "greenapi" (ברירת מחדל) — דרך תשתית ה-WhatsApp הקיימת, ממופע הפרויקט/
//     הלקוח בלבד (לעולם לא ממספר הסוכנות — אינווריאנט; מתג בדיקה בלבד
//     SALESBOT_ALLOW_AGENCY=1 מתיר נפילה למספר הסוכנות לניסוי חי).
//   • "meta"     — WhatsApp Cloud API הרשמי של מטא (דורש WABA + טוקן).
//   • "inforu"   — ערוץ legacy אופציונלי (נשמר לתאימות).
//
// בטוח כברירת מחדל: כל ספק שאינו מוגדר מחזיר שגיאה מובנית ולא שולח כלום.
// נקרא אך ורק במצב "חי" מגודר ב-orchestrate (enabled && !dryRun && מעקות עברו).
// ---------------------------------------------------------------------------

import { sendWhatsappRaw } from "@/lib/whatsapp";
import { resolveWaInstance, agencyWaCreds } from "@/lib/wa/instances";

export type BotChannel = "greenapi" | "inforu" | "meta";

export interface BotSendInput {
  channel: string; // salesBot.channel
  projectId: string;
  clientId?: string | null;
  to: string; // מספר הנמען (הליד)
  text: string; // גוף ההודעה
  senderPhone?: string | null; // מספר השולח (לרפרנס / ל-inforu)
}

export interface SendResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
  httpStatus?: number;
}

// נרמול מספר לפורמט בינלאומי ללא +‎ (0501234567 → 972501234567).
function toIntl(phone: string): string {
  let d = String(phone).replace(/\D/g, "");
  if (d.startsWith("972")) return d;
  if (d.startsWith("0")) return "972" + d.slice(1);
  return d;
}

// ===========================================================================
// Green API — הערוץ הילידי. שולח ממופע הפרויקט/הלקוח בלבד (allowAgency=false).
// ===========================================================================
async function sendViaGreenApi(input: BotSendInput): Promise<SendResult> {
  // אינווריאנט: שליחה ממופע הפרויקט/הלקוח בלבד.
  let creds = await resolveWaInstance({
    projectId: input.projectId,
    clientId: input.clientId ?? undefined,
    allowAgency: false,
  });

  // מתג בדיקה בלבד (SALESBOT_ALLOW_AGENCY=1): אם לפרויקט אין מופע משלו, מותר
  // ליפול למספר הסוכנות (למשל המספר של אפולו) כדי להתנסות חי. כבוי כברירת מחדל;
  // אינו משפיע על פרויקט שיש לו מופע משלו. מוסר אחרי הניסוי.
  let usedAgency = false;
  if (!creds && process.env.SALESBOT_ALLOW_AGENCY === "1") {
    creds = agencyWaCreds();
    usedAgency = Boolean(creds);
  }

  if (!creds) return { ok: false, error: "no_project_wa_instance" };
  if (usedAgency) console.warn("[salesbot:test] שליחה ממספר הסוכנות (SALESBOT_ALLOW_AGENCY)");
  const r = await sendWhatsappRaw(input.to, input.text, creds);
  return { ok: r.ok, providerMessageId: r.idMessage, error: r.error };
}

// ===========================================================================
// Meta WhatsApp Cloud API — הערוץ הרשמי. דורש טוקן ומזהה מספר (WABA).
// אישורים ב-Vercel env: WHATSAPP_CLOUD_TOKEN + WHATSAPP_CLOUD_PHONE_ID.
// ===========================================================================
const META_GRAPH = process.env.WHATSAPP_CLOUD_GRAPH || "https://graph.facebook.com/v21.0";

export function metaConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_CLOUD_PHONE_ID);
}

async function sendViaMeta(input: BotSendInput): Promise<SendResult> {
  const token = process.env.WHATSAPP_CLOUD_TOKEN;
  const phoneId = process.env.WHATSAPP_CLOUD_PHONE_ID;
  if (!token || !phoneId) return { ok: false, error: "meta_not_configured" };
  try {
    const res = await fetch(`${META_GRAPH}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: toIntl(input.to),
        type: "text",
        text: { preview_url: false, body: input.text },
      }),
    });
    const txt = await res.text();
    if (!res.ok) return { ok: false, error: `http_${res.status}: ${txt.slice(0, 300)}`, httpStatus: res.status };
    let providerMessageId: string | undefined;
    try {
      const j = JSON.parse(txt) as { messages?: Array<{ id?: string }> };
      providerMessageId = j.messages?.[0]?.id || undefined;
    } catch {
      /* 2xx ללא JSON — נחשב הצלחה */
    }
    return { ok: true, providerMessageId, httpStatus: res.status };
  } catch (e) {
    return { ok: false, error: `fetch_error: ${(e as Error).message}`.slice(0, 300) };
  }
}

// ===========================================================================
// InforU (legacy, API v2). אישורים: INFORU_BASIC, או INFORU_USER+INFORU_TOKEN.
// נתיב ה-WhatsApp ניתן לכוונון ב-INFORU_WA_PATH עד לאישור הסכמה מול InforU.
// ===========================================================================
const INFORU_BASE = process.env.INFORU_BASE_URL || "https://capi.inforu.co.il/api/v2";
const INFORU_WA_PATH = process.env.INFORU_WA_PATH || "/WhatsApp/SendMessage";

export function inforuBasicAuth(): string | null {
  const direct = process.env.INFORU_BASIC;
  if (direct && direct.trim()) return direct.trim();
  const user = process.env.INFORU_USER;
  const token = process.env.INFORU_TOKEN;
  if (user && token) return Buffer.from(`${user}:${token}`).toString("base64");
  return null;
}

export function inforuConfigured(): boolean {
  return Boolean(inforuBasicAuth());
}

async function sendViaInforu(input: BotSendInput): Promise<SendResult> {
  const auth = inforuBasicAuth();
  if (!auth) return { ok: false, error: "inforu_not_configured" };

  const body = {
    Data: {
      Message: input.text,
      Recipients: [{ Phone: input.to }],
      ...(input.senderPhone ? { Sender: input.senderPhone } : {}),
    },
  };
  try {
    const res = await fetch(`${INFORU_BASE}${INFORU_WA_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
      body: JSON.stringify(body),
    });
    const txt = await res.text();
    if (!res.ok) return { ok: false, error: `http_${res.status}: ${txt.slice(0, 300)}`, httpStatus: res.status };
    try {
      const j = JSON.parse(txt) as Record<string, unknown>;
      const data = (j.Data ?? {}) as Record<string, unknown>;
      const detailed = (j.DetailedData ?? []) as Array<Record<string, unknown>>;
      const providerMessageId =
        String(detailed[0]?.MessageId ?? data.MessageId ?? j.MessageId ?? "") || undefined;
      const statusRaw = j.StatusId ?? data.StatusId;
      if (statusRaw !== undefined && Number(statusRaw) < 1) {
        return {
          ok: false,
          error: `inforu_status_${statusRaw}: ${String(j.StatusDescription ?? "")}`.slice(0, 300),
          httpStatus: res.status,
        };
      }
      return { ok: true, providerMessageId, httpStatus: res.status };
    } catch {
      return { ok: true, httpStatus: res.status };
    }
  } catch (e) {
    return { ok: false, error: `fetch_error: ${(e as Error).message}`.slice(0, 300) };
  }
}

// ===========================================================================
// המנתב — בוחר ספק לפי channel. ברירת מחדל: greenapi.
// ===========================================================================
export async function sendBotMessage(input: BotSendInput): Promise<SendResult> {
  if (!input.to || !input.text) return { ok: false, error: "missing_to_or_text" };
  const ch = (input.channel || "greenapi").toLowerCase();
  if (ch === "greenapi") return sendViaGreenApi(input);
  if (ch === "meta") return sendViaMeta(input);
  if (ch === "inforu") return sendViaInforu(input);
  return { ok: false, error: `unknown_channel_${ch}` };
}
