// ---------------------------------------------------------------------------
// פרסר סובלני להודעה נכנסת מ-InforU (ומספקים אחרים). איננו יודעים עדיין את
// הסכמה המדויקת של InforU, לכן הפרסר מנסה מגוון שמות שדה נפוצים ותמיד שומר
// את הגוף הגולמי. ה-endpoint מתעד את הגולמי ל-Vercel Logs — וכך נלמד את
// הסכמה האמיתית מההודעה הראשונה, בלי תלות בתיעוד. פונקציה טהורה ובדיקה.
// ---------------------------------------------------------------------------

export interface NormalizedInbound {
  fromPhone: string | null; // השולח (הליד)
  toPhone: string | null; // המספר העסקי שקיבל
  text: string | null; // גוף ההודעה
  messageId: string | null;
  timestamp: string | null;
  channel: string | null; // "whatsapp" | "sms" | ...
  raw: unknown; // הגוף המקורי, תמיד נשמר
}

// שמות שדה מועמדים לכל ערך (רגישות-רישיות מנוטרלת). מורחב ברגע שנראה את
// הסכמה האמיתית של InforU מהלוג.
const KEYS = {
  fromPhone: ["from", "sender", "phone", "msisdn", "source", "phonenumber", "sendernumber", "customerphone", "mobile", "fromphone"],
  toPhone: ["to", "recipient", "destination", "did", "businessnumber", "number", "tophone", "target", "shortcode"],
  text: ["text", "body", "message", "content", "messagetext", "msg", "messagebody"],
  messageId: ["messageid", "id", "msgid", "message_id", "mid"],
  timestamp: ["timestamp", "time", "date", "createdat", "datetime", "receivedat"],
  channel: ["channel", "type", "source", "platform", "medium"],
};

// ממפה כל מפתח של אובייקט לערכו, עם המפתח ב-lowercase. שטוח + רמת-קינון אחת.
function flatten(obj: unknown, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!obj || typeof obj !== "object") return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = k.toLowerCase();
    if (v !== null && typeof v === "object" && depth < 2) {
      // קינון: מיזוג שדות פנימיים (למשל Data/Message/payload), בלי לדרוס קיים.
      const inner = flatten(v, depth + 1);
      for (const [ik, iv] of Object.entries(inner)) {
        if (!(ik in out)) out[ik] = iv;
      }
    } else if (!(key in out)) {
      out[key] = v;
    }
  }
  return out;
}

function pick(flat: Record<string, unknown>, candidates: string[]): string | null {
  for (const c of candidates) {
    const v = flat[c];
    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
  }
  return null;
}

// נרמול best-effort. לא זורק לעולם — החזר מבנה עם nullים ושמור raw.
export function parseInboundPayload(raw: unknown): NormalizedInbound {
  const flat = flatten(raw);
  return {
    fromPhone: pick(flat, KEYS.fromPhone),
    toPhone: pick(flat, KEYS.toPhone),
    text: pick(flat, KEYS.text),
    messageId: pick(flat, KEYS.messageId),
    timestamp: pick(flat, KEYS.timestamp),
    channel: pick(flat, KEYS.channel),
    raw,
  };
}

// מנרמל מספר טלפון ישראלי בסיסי להשוואה: רק ספרות, 0 מוביל מ-972.
export function normalizePhone(p: string | null | undefined): string | null {
  if (!p) return null;
  let d = String(p).replace(/\D/g, "");
  if (d.startsWith("972")) d = "0" + d.slice(3);
  return d || null;
}
