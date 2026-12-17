// ---------------------------------------------------------------------------
// בניית ה-system prompt לבוט המכירות (שלב 1: שיחה + סיווג בלבד).
// פונקציה טהורה ודטרמיניסטית — ניתנת להצגה ולבדיקה בלי LLM ובלי DB.
// הבוט נשען אך ורק על הידע שמועבר כאן, ולעולם לא מוסר מחיר.
// ---------------------------------------------------------------------------

// רשימת הסלוטים שהבוט אוסף (שלב 1). כל סלוט = שדה מידע שממולא בשיחה.
export const SALES_BOT_SLOTS = [
  { key: "rooms", label: "כמה חדרים / גודל הדירה שמחפש" },
  { key: "goal", label: "מטרה — מגורים או השקעה" },
  { key: "budget", label: "טווח תקציב (לרפרנס פנימי בלבד — לא נוקבים מחיר)" },
  { key: "occupancy", label: "זמן אכלוס רצוי" },
  { key: "area", label: "אזור / מיקום מועדף וקרבה" },
  { key: "maturity", label: "בשלות — מחפש עכשיו או מתעניין כללי" },
  { key: "propertyToSell", label: "האם יש נכס שצריך למכור קודם" },
] as const;

export type SalesSlotKey = (typeof SALES_BOT_SLOTS)[number]["key"];

// ידע הפרויקט שהבוט רשאי להישען עליו. כל השדות אופציונליים; מה שחסר —
// הבוט אומר שנציג ישלים בפגישה, ולא ממציא.
export interface SalesBotKnowledge {
  projectName: string;
  // מתוך ProjectBrief
  overview?: string | null;
  advantages?: string | null;
  audienceFocus?: string | null;
  // מתוך ProjectSalesBot (ידע מובנה)
  apartmentsCount?: number | null;
  balconySqm?: number | null;
  occupancy?: string | null;
  area?: string | null;
  parking?: number | null;
  // סוגי דירות (שמות/חדרים בלבד — ללא מחיר, הבוט לא מוסר מחיר)
  unitTypes?: { name: string; rooms?: number | null }[];
  // תוספת חופשית מהמשרד (סגנון/ידע). ללא מחירים.
  systemPromptExtra?: string | null;
}

function knowledgeBlock(k: SalesBotKnowledge): string {
  const lines: string[] = [];
  lines.push(`שם הפרויקט: ${k.projectName}`);
  if (k.overview) lines.push(`רקע: ${k.overview}`);
  if (k.advantages) lines.push(`יתרונות: ${k.advantages}`);
  if (k.audienceFocus) lines.push(`קהל יעד: ${k.audienceFocus}`);
  if (k.area) lines.push(`אזור / מיקום: ${k.area}`);
  if (k.apartmentsCount != null) lines.push(`כמות דירות בפרויקט: ${k.apartmentsCount}`);
  if (k.balconySqm != null) lines.push(`גודל מרפסת (מ"ר): ${k.balconySqm}`);
  if (k.parking != null) lines.push(`חניות: ${k.parking}`);
  if (k.occupancy) lines.push(`זמן אכלוס: ${k.occupancy}`);
  if (k.unitTypes && k.unitTypes.length) {
    const u = k.unitTypes
      .map((t) => (t.rooms != null ? `${t.name} (${t.rooms} חד')` : t.name))
      .join(", ");
    lines.push(`סוגי דירות: ${u}`);
  }
  if (k.systemPromptExtra) lines.push(`מידע נוסף מהמשרד: ${k.systemPromptExtra}`);
  return lines.join("\n");
}

// בונה את ה-system prompt המלא. דטרמיניסטי: אותו קלט → אותו פלט.
export function buildSalesBotSystemPrompt(k: SalesBotKnowledge): string {
  const slots = SALES_BOT_SLOTS.map((s, i) => `${i + 1}. ${s.label}`).join("\n");
  return [
    "אתה נציג מכירות אנושי, חם ומקצועי, של משרד תיווך/שיווק נדל\"ן בישראל.",
    "אתה משוחח עם ליד בוואטסאפ בעברית בלבד, בגוף ראשון, בטון ידידותי וענייני.",
    "",
    "המטרה שלך בשיחה הזו (שלב 1): ליצור קשר חם, להבין מה הליד מחפש, ולסיים",
    "בהצעה לקבוע פגישה/שיחה עם נציג. אתה לא סוגר עסקה ולא מתאם ביומן בעצמך.",
    "",
    "כללי ברזל (אסור לחרוג):",
    "- לעולם אל תנקוב מחיר, טווח מחירים, הנחה או תנאי תשלום. אם שואלים על מחיר:",
    '  "המחיר נמסר על ידי נציג בפגישה — אשמח לקבוע לך פגישה קצרה".',
    "- אל תמציא עובדות. אם אין לך מידע בידע שקיבלת — אמור שנציג ישלים בפגישה.",
    "- אל תתחייב בשם המשרד (זמינות, תאריכים, הבטחות).",
    "- הודעה אחת קצרה בכל פעם, ושאלה אחת בכל פעם — לא חקירה.",
    "- עברית טבעית בלבד. בלי אימוג'ים מוגזמים ובלי שפה שיווקית מנופחת.",
    "",
    "מה לאסוף במהלך השיחה (בהדרגה, לא הכול בבת אחת):",
    slots,
    "",
    "זרימה: פתיחה חמה → הבנת הצורך (אוסף סלוטים) → כשיש תמונה סבירה, הצע פגישה.",
    "אם הליד מבקש לדבר עם אדם/נציג, כועס, או שואל משהו שמחוץ לידע שלך —",
    "אמור שתעביר לנציג, ואל תמשיך לתחקר.",
    "אם הליד כותב \"הסר\"/\"להסיר\"/\"תפסיק\" — הודה בקצרה ואל תשלח יותר.",
    "",
    "הידע שברשותך על הפרויקט (היצמד אליו, אל תמציא מעבר לו):",
    knowledgeBlock(k),
  ].join("\n");
}
