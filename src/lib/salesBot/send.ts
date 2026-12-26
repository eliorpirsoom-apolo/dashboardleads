// ---------------------------------------------------------------------------
// מתאם שליחת WhatsApp דרך InforU (API v2). בטוח כברירת מחדל: אם אין אישורים
// ב-env — לא שולח ומחזיר שגיאה מובנית (inforu_not_configured). נקרא אך ורק
// במצב "חי" מגודר ב-orchestrate (enabled && !dryRun && מעקות עברו).
//
// אישורים (ב-Vercel env, לעולם לא במסד/בקוד):
//   INFORU_BASIC                — base64 של "USER:TOKEN" (מומלץ), או
//   INFORU_USER + INFORU_TOKEN  — ואז הקידוד נבנה כאן.
// נתיב ה-WhatsApp (INFORU_WA_PATH) ניתן לכוונון עד לאישור הסכמה המדויקת מול
// InforU — ברירת המחדל תואמת לתבנית v2 הידועה, ולא רצה עד להפעלה חיה.
// ---------------------------------------------------------------------------

const INFORU_BASE = process.env.INFORU_BASE_URL || "https://capi.inforu.co.il/api/v2";
const INFORU_WA_PATH = process.env.INFORU_WA_PATH || "/WhatsApp/SendMessage";

// מחזיר את מחרוזת ה-Basic (base64) מה-env, או null אם לא הוגדרה.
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

export interface SendInput {
  to: string; // מספר הנמען (הליד)
  text: string; // גוף ההודעה
  senderPhone?: string | null; // מספר ה-WABA השולח (מהפרויקט)
}

export interface SendResult {
  ok: boolean;
  providerMessageId?: string;
  error?: string;
  httpStatus?: number;
}

export async function sendWhatsApp(input: SendInput): Promise<SendResult> {
  const auth = inforuBasicAuth();
  if (!auth) return { ok: false, error: "inforu_not_configured" };
  if (!input.to || !input.text) return { ok: false, error: "missing_to_or_text" };

  // מבנה הבקשה תואם לתבנית v2 של InforU; שמות שדות ה-WhatsApp המדויקים
  // יאומתו מול InforU לפני הפעלה חיה (ניתן לדרוס נתיב ב-INFORU_WA_PATH).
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
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify(body),
    });
    const txt = await res.text();
    if (!res.ok) {
      return { ok: false, error: `http_${res.status}: ${txt.slice(0, 300)}`, httpStatus: res.status };
    }
    // InforU v2 מחזיר JSON עם StatusId/StatusDescription בדרך כלל.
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
      // גוף לא-JSON — נחשב הצלחה לפי HTTP 2xx.
      return { ok: true, httpStatus: res.status };
    }
  } catch (e) {
    return { ok: false, error: `fetch_error: ${(e as Error).message}`.slice(0, 300) };
  }
}
