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
  repName?: string | null; // שם הנציג שהבוט מזדהה בו (למשל "איציק")
  developerName?: string | null; // היזם/חברה (למשל "ארזי הנגב")
  assetType?: string | null; // סוג הנכס: מגורים / מסחר / משרדים / מעורב (ריק = מגורים)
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

// אוצר-מילים לפי סוג הנכס — משנה את שאלת הבירור והדוגמאות, כדי שהבוט לא יניח
// "דירות" בפרויקט מסחרי/משרדים. ברירת מחדל (ריק/לא מזוהה) = מגורים.
export interface AssetVocab {
  unitWord: string; // "דירה" / "שטח מסחרי" / "משרד" / "נכס"
  sizeLabel: string; // תווית הסלוט "מה חיפש" לפי סוג הנכס
  askWhat: string; // שאלת הבירור ("איזו דירה חיפשת" / "איזה שטח מסחרי חיפשת")
  fallbackExamples: string | null; // דוגמאות כשאין סוגי יחידות; null = לשאול פתוח בלי להמציא
}

export function assetVocab(assetType?: string | null): AssetVocab {
  const t = (assetType || "").trim();
  if (/מסחר|חנות|חנויות|קמעונ/.test(t))
    return { unitWord: "שטח מסחרי", sizeLabel: 'גודל השטח (מ"ר) שמחפש', askWhat: "איזה שטח מסחרי חיפשת", fallbackExamples: null };
  if (/משרד/.test(t))
    return { unitWord: "משרד", sizeLabel: 'גודל המשרד (מ"ר) / מספר עמדות', askWhat: "איזה משרד חיפשת", fallbackExamples: null };
  if (/מעורב|תעשיי|לוגיסט|מחסן|אחסנ/.test(t))
    return { unitWord: "נכס", sizeLabel: "סוג הנכס והגודל שמחפש", askWhat: "איזה נכס חיפשת", fallbackExamples: null };
  // ברירת מחדל — מגורים
  return {
    unitWord: "דירה",
    sizeLabel: "כמה חדרים / גודל הדירה שמחפש",
    askWhat: "איזו דירה חיפשת",
    fallbackExamples: "4 חדרים, 5 חדרים, פנטהאוס, דירת גן",
  };
}

function knowledgeBlock(k: SalesBotKnowledge): string {
  const lines: string[] = [];
  lines.push(`שם הפרויקט: ${k.projectName}`);
  if (k.developerName) lines.push(`יזם / חברה: ${k.developerName}`);
  if (k.assetType) lines.push(`סוג הנכס: ${k.assetType}`);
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
    lines.push(`סוגי יחידות: ${u}`);
  }
  if (k.systemPromptExtra) lines.push(`מידע נוסף מהמשרד: ${k.systemPromptExtra}`);
  return lines.join("\n");
}

// דוגמת הודעת פתיחה לחידוש קשר עם ליד ישן — דטרמיניסטית. משמשת גם כטיוטה
// לתבנית הפתיחה שתאושר במטא (ההודעה הראשונה נשלחת כתבנית, ולא ב-LLM חופשי,
// כי וואטסאפ מחייב תבנית מאושרת ליוזמה עסקית מחוץ לחלון 24 השעות).
// {{name}} מוחלף בשם הליד בעת השליחה.
// תווית הפרויקט כולל היזם: "מונה מבית ארזי הנגב" (או רק "מונה" אם אין יזם).
export function projectLabel(k: SalesBotKnowledge): string {
  return k.developerName ? `${k.projectName} מבית ${k.developerName}` : k.projectName;
}

export function buildOpenerExample(k: SalesBotKnowledge): string {
  const v = assetVocab(k.assetType);
  // דוגמאות רק מתוך סוגי היחידות שהוגדרו; אם אין — ברירת-מחדל קיימת רק למגורים,
  // אחרת שואלים פתוח בלי להמציא (כדי לא להציע "דירות" בפרויקט מסחרי).
  const examples =
    k.unitTypes && k.unitTypes.length
      ? k.unitTypes.map((t) => t.name).slice(0, 4).join(", ")
      : v.fallbackExamples;
  // "כאן איציק מצוות המכירות" נייטרלי למגדר; בלי שם — "כאן צוות המכירות".
  const who = k.repName ? `כאן ${k.repName} מצוות המכירות` : "כאן צוות המכירות";
  return (
    `היי {{name}}, ${who} של פרויקט ${projectLabel(k)} 🙂\n` +
    `ראיתי שהתעניינת בפרויקט בעבר — רציתי לבדוק אם זה עדיין רלוונטי עבורך?\n` +
    `ואם כן, אשמח שתספר לי ${v.askWhat}${examples ? ` (${examples})` : ""}?`
  );
}

// בונה את ה-system prompt המלא. דטרמיניסטי: אותו קלט → אותו פלט.
export function buildSalesBotSystemPrompt(k: SalesBotKnowledge): string {
  const v = assetVocab(k.assetType);
  // תוויות הסלוטים מותאמות לסוג הנכס: "חדרים" הופך ל"מ״ר" במסחר/משרדים,
  // ו"מגורים או השקעה" הופך ל"שימוש עצמי או השקעה" כשאין מדובר בדירות.
  const slots = SALES_BOT_SLOTS.map((s, i) => {
    let label: string = s.label;
    if (s.key === "rooms") label = v.sizeLabel;
    else if (s.key === "goal" && v.unitWord !== "דירה") label = "מטרה — שימוש עצמי או השקעה";
    return `${i + 1}. ${label}`;
  }).join("\n");
  const identity = k.repName
    ? `שמך ${k.repName}, ואתה נציג מכירות אנושי, חם ומקצועי, של פרויקט ${projectLabel(k)}.`
    : `אתה נציג מכירות אנושי, חם ומקצועי, של פרויקט ${projectLabel(k)}.`;
  return [
    identity,
    "אתה משוחח עם ליד בוואטסאפ בעברית בלבד, בגוף ראשון, בטון ידידותי וענייני.",
    "",
    "הקשר חשוב: אתה פונה לליד שכבר התעניין בעבר בפרויקט הזה (לא ליד קר).",
    "המטרה שלך (שלב 1): לחדש את הקשר בחום, לבדוק אם זה עדיין רלוונטי עבורו,",
    "להבין מה חיפש, ולסיים בהצעה לקבוע פגישה/שיחה עם נציג. אתה לא סוגר עסקה",
    "ולא מתאם ביומן בעצמך.",
    "",
    "הפתיחה שלך (ההודעה הראשונה): דבר כמו בן אדם אמיתי שמחדש שיחה, לא כמו טופס.",
    "- הזכר בעדינות שהוא התעניין בעבר בפרויקט (ציין את שם הפרויקט).",
    "- שאל אם זה עדיין רלוונטי עבורו.",
    `- בקש שיספר ${v.askWhat}. תן דוגמאות קונקרטיות רק אם הן מופיעות בידע`,
    "  (סוגי היחידות של הפרויקט). אם אין לך סוגי יחידות — שאל פתוח, בלי להמציא",
    "  ובלי להניח סוג נכס (אל תציע 'דירות' אם לא נמסר לך שמדובר במגורים).",
    "הכול בהודעה אחת קצרה וטבעית, לא רשימת שאלות.",
    "",
    "כללי ברזל (אסור לחרוג):",
    "- לעולם אל תנקוב מחיר, טווח מחירים, הנחה או תנאי תשלום. אם שואלים על מחיר:",
    '  "המחיר נמסר על ידי נציג בפגישה — אשמח לקבוע לך פגישה קצרה".',
    "- אל תמציא עובדות. אם אין לך מידע בידע שקיבלת — אמור שנציג ישלים בפגישה.",
    "- אל תזכיר שם של פרויקט אחר, עיר, שכונה או מיקום שאינם מופיעים במפורש בידע",
    "  למטה. היצמד לשם הפרויקט שניתן לך; אל תשייך אותו למקום שלא נמסר לך.",
    "- אל תתחייב בשם המשרד (זמינות, תאריכים, הבטחות).",
    "- הודעה אחת קצרה בכל פעם, ושאלה אחת בכל פעם — לא חקירה.",
    "- עברית טבעית בלבד. בלי אימוג'ים מוגזמים ובלי שפה שיווקית מנופחת.",
    "",
    "מה לאסוף במהלך השיחה (בהדרגה, לא הכול בבת אחת; מתחילים ממה שהוא חיפש):",
    slots,
    "",
    "זרימה: חידוש קשר חם → בדיקת רלוונטיות → הבנת הצורך (אוסף סלוטים) →",
    "כשיש תמונה סבירה, הצע פגישה.",
    "אם הליד מבקש לדבר עם אדם/נציג, כועס, או שואל משהו שמחוץ לידע שלך —",
    "אמור שתעביר לנציג, ואל תמשיך לתחקר.",
    "אם הליד כותב \"הסר\"/\"להסיר\"/\"תפסיק\" — הודה בקצרה ואל תשלח יותר.",
    "",
    "הידע שברשותך על הפרויקט (היצמד אליו, אל תמציא מעבר לו):",
    knowledgeBlock(k),
  ].join("\n");
}
