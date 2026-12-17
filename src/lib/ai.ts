// ---------------------------------------------------------------------------
// עוזר AI כללי (OpenAI chat) לשימוש חוזר — ברכות, סיכומים, ניסוחים.
// מדלג/זורק אם אין מפתח. משתף את OPENAI_API_KEY עם מנוע התמלול.
// ---------------------------------------------------------------------------

const OPENAI_BASE = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";

export function aiConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY);
}

export async function aiComplete(opts: {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  model?: string;
}): Promise<string> {
  if (!aiConfigured()) throw new Error("OpenAI לא מוגדר");
  const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: opts.model || process.env.OPENAI_SUMMARY_MODEL || "gpt-4o-mini",
      temperature: opts.temperature ?? 0.7,
      max_tokens: opts.maxTokens ?? 400,
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: opts.user },
      ],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text).choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}

// תור בשיחה רב-תורית: תפקיד + תוכן. "user" = הליד, "assistant" = הבוט.
export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

// שיחה רב-תורית (multi-turn) — הרחבה של aiComplete עבור בוט המכירות:
// system אחד + היסטוריית תורים מלאה. מחזיר את תשובת העוזר הבאה.
// תוספת טהורה; לא משנה את aiComplete/aiVision/aiReadDocument.
export async function aiChat(opts: {
  system: string;
  messages: ChatTurn[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
}): Promise<string> {
  if (!aiConfigured()) throw new Error("OpenAI לא מוגדר");
  const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: opts.model || process.env.OPENAI_CHAT_MODEL || process.env.OPENAI_SUMMARY_MODEL || "gpt-4o-mini",
      temperature: opts.temperature ?? 0.5,
      max_tokens: opts.maxTokens ?? 400,
      messages: [
        { role: "system", content: opts.system },
        ...opts.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text).choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}

// כמו aiComplete, אך עם תמונה (OCR/ראייה). gpt-4o-mini תומך בקלט תמונה.
// imageUrl יכול להיות data:base64 או URL ציבורי; משמש לפענוח דף פגישה מצולם.
export async function aiVision(opts: {
  system: string;
  user: string;
  imageUrl: string;
  temperature?: number;
  maxTokens?: number;
  model?: string;
}): Promise<string> {
  if (!aiConfigured()) throw new Error("OpenAI לא מוגדר");
  const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: opts.model || process.env.OPENAI_VISION_MODEL || "gpt-4o-mini",
      temperature: opts.temperature ?? 0.2,
      max_tokens: opts.maxTokens ?? 1500,
      messages: [
        { role: "system", content: opts.system },
        {
          role: "user",
          content: [
            { type: "text", text: opts.user },
            { type: "image_url", image_url: { url: opts.imageUrl } },
          ],
        },
      ],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text).choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}

// קריאת מסמך (תמונה או PDF) ב-gpt-4o. לתמונה שולחים image_url; ל-PDF שולחים
// חלק תוכן מסוג file עם file_data (base64) — gpt-4o קורא PDF ישירות ב-API,
// בלי המרה מקומית. dataUrl = "data:<mime>;base64,<...>".
export async function aiReadDocument(opts: {
  system: string;
  user: string;
  dataUrl: string;
  mime: string;
  fileName?: string;
  temperature?: number;
  maxTokens?: number;
  model?: string;
}): Promise<string> {
  if (!aiConfigured()) throw new Error("OpenAI לא מוגדר");
  const isPdf = opts.mime === "application/pdf" || /\.pdf$/i.test(opts.fileName || "");
  const part = isPdf
    ? { type: "file", file: { filename: opts.fileName || "document.pdf", file_data: opts.dataUrl } }
    : { type: "image_url", image_url: { url: opts.dataUrl } };
  const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: opts.model || process.env.OPENAI_VISION_MODEL || "gpt-4o",
      temperature: opts.temperature ?? 0.2,
      max_tokens: opts.maxTokens ?? 800,
      messages: [
        { role: "system", content: opts.system },
        { role: "user", content: [{ type: "text", text: opts.user }, part] },
      ],
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}: ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text).choices?.[0]?.message?.content?.trim() ?? "";
  } catch {
    return "";
  }
}
