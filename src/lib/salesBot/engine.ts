// ---------------------------------------------------------------------------
// מנוע השיחה של בוט המכירות (שלב 1). מחולק לשניים:
//   1. חלק טהור ודטרמיניסטי — סיווג הודעה נכנסת, חילוץ סלוטים, מכונת-מצבים.
//      ניתן לבדיקה מלאה בלי LLM ובלי DB.
//   2. generateBotReply — העטיפה היחידה שקוראת ל-LLM (רצה על Vercel).
// במצב יבש (dryRun) שום הודעה לא נשלחת בפועל — רק מחושבת ומתועדת.
// ---------------------------------------------------------------------------

import { type SalesSlotKey } from "./prompt";

export type ConversationState =
  | "new"
  | "opener_sent"
  | "engaged"
  | "qualifying"
  | "meeting_offered"
  | "handed_off"
  | "opted_out"
  | "stalled"
  | "done";

export type Slots = Partial<Record<SalesSlotKey, string>>;

// כמה סלוטים מלאים נדרשים כדי לעבור להצעת פגישה.
export const MEETING_READY_THRESHOLD = 3;

export interface IncomingClassification {
  optOut: boolean; // ביקש הסרה
  wantsHuman: boolean; // ביקש לדבר עם נציג / כועס / מחוץ לתחום
}

const OPT_OUT_RE = /(^|\s)(הסר|להסיר|תסיר|תפסיק|תפסיקו|stop|unsubscribe)(\s|$|!|\.)/i;
const WANTS_HUMAN_RE =
  /(נציג|אנושי|בן אדם|מישהו אמיתי|לדבר עם|תעביר|נציגה|מוקד|שירות לקוחות)/i;

// סיווג הודעה נכנסת מהליד — טהור, ללא תלות ב-LLM.
export function classifyIncoming(text: string): IncomingClassification {
  const t = (text || "").trim();
  return {
    optOut: OPT_OUT_RE.test(t),
    wantsHuman: WANTS_HUMAN_RE.test(t),
  };
}

// חילוץ סלוטים היוריסטי מהודעה חופשית. שמרני בכוונה: ממלא רק מה שברור,
// ולא דורס ערך קיים. מיזוג מעל הסלוטים הקודמים.
export function extractSlots(text: string, prev: Slots = {}): Slots {
  const t = (text || "").trim();
  const next: Slots = { ...prev };

  // חדרים: "4 חדרים", "3.5 חד'"
  const rooms = t.match(/(\d+(?:\.\d+)?)\s*(?:חדרים|חדר|חד['׳]?)/);
  if (rooms && next.rooms == null) next.rooms = rooms[1];

  // מטרה: מגורים / השקעה
  if (next.goal == null) {
    if (/(השקע|תשוא|להשקיע|נדל["׳]ן להשקעה)/i.test(t)) next.goal = "השקעה";
    else if (/(מגורים|לגור|גור|בית למשפחה|דירה למגורים)/i.test(t)) next.goal = "מגורים";
  }

  // תקציב (לרפרנס בלבד): מספרים עם מיליון/אלף/₪/ש"ח
  if (next.budget == null) {
    const budget = t.match(/(\d[\d.,]*)\s*(מיליון|מליון|אלף|₪|ש["׳]?ח)/i);
    if (budget) next.budget = `${budget[1]} ${budget[2]}`;
  }

  // בשלות: עכשיו/בקרוב מול מתעניין כללי
  if (next.maturity == null) {
    if (/(עכשיו|מיידי|בקרוב|רציני|מחפש כרגע|דחוף)/i.test(t)) next.maturity = "מחפש עכשיו";
    else if (/(כללי|רק מתעניין|סתם בודק|לטווח ארוך|בעתיד)/i.test(t)) next.maturity = "מתעניין כללי";
  }

  // נכס למכירה
  if (next.propertyToSell == null) {
    if (/(צריך למכור|יש לי דירה|למכור קודם|אחרי שאמכור|יש נכס)/i.test(t)) next.propertyToSell = "כן";
    else if (/(אין לי מה למכור|לא צריך למכור|אין נכס)/i.test(t)) next.propertyToSell = "לא";
  }

  // זמן אכלוס: "תוך שנה", "בעוד חצי שנה", "מיידי"
  if (next.occupancy == null) {
    const occ = t.match(/(תוך|בעוד|עד)\s*[^,.\n]{1,20}(שנה|שנים|חודש|חודשים)/);
    if (occ) next.occupancy = occ[0];
  }

  return next;
}

export function countFilledSlots(slots: Slots): number {
  return Object.values(slots).filter((v) => v != null && String(v).trim() !== "").length;
}

// מכונת-המצבים — טהורה. מקבלת את המצב הנוכחי, הסלוטים לאחר העדכון,
// והסיווג, ומחזירה את המצב הבא. לא מבצעת תופעות לוואי.
export function nextState(
  current: ConversationState,
  slots: Slots,
  cls: IncomingClassification
): ConversationState {
  // מצבי-קצה סופיים — לא ממשיכים מהם.
  if (current === "opted_out" || current === "done") return current;

  if (cls.optOut) return "opted_out";
  if (cls.wantsHuman) return "handed_off";
  if (current === "handed_off") return "handed_off";

  // יש מספיק מידע? הצע פגישה.
  if (countFilledSlots(slots) >= MEETING_READY_THRESHOLD) return "meeting_offered";

  // אחרת — אנחנו באמצע איסוף.
  if (current === "new" || current === "opener_sent" || current === "engaged") return "qualifying";
  return "qualifying";
}

export interface DryTurnInput {
  state: ConversationState;
  slots: Slots;
  incoming: string;
}

export interface DryTurnResult {
  state: ConversationState;
  slots: Slots;
  classification: IncomingClassification;
  // האם המנוע מתכוון לשלוח תשובה (במצב יבש: רק מחושב, לא נשלח).
  shouldReply: boolean;
  // כוונת התשובה — לדיאגנוסטיקה/לוג, לא טקסט ה-LLM עצמו.
  replyIntent: "qualify" | "offer_meeting" | "handoff" | "none";
}

// צעד יבש אחד — טהור, בלי LLM. מחשב מצב/סלוטים/כוונה מהודעה נכנסת.
export function runDryTurn(input: DryTurnInput): DryTurnResult {
  const cls = classifyIncoming(input.incoming);
  const slots = extractSlots(input.incoming, input.slots);
  const state = nextState(input.state, slots, cls);

  let replyIntent: DryTurnResult["replyIntent"] = "qualify";
  let shouldReply = true;
  if (state === "opted_out") {
    replyIntent = "none";
    shouldReply = false; // "הסר" — אין יותר הודעות
  } else if (state === "handed_off") {
    replyIntent = "handoff";
  } else if (state === "meeting_offered") {
    replyIntent = "offer_meeting";
  }

  return { state, slots, classification: cls, shouldReply, replyIntent };
}
