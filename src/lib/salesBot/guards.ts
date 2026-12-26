// ---------------------------------------------------------------------------
// מעקות שליחה לבוט המכירות — פונקציות טהורות, נבדקות ללא רשת/DB:
//   • שעות שקט (שעון ישראל, Asia/Jerusalem — עמיד לשעון קיץ/חורף של השרת)
//   • תקרת הודעות לשיחה
//   • תקרת הודעות יוצאות ב-24 השעות האחרונות
// נאכפות רק במצב "חי" (enabled && !dryRun); במצב יבש הן מחושבות ומתועדות בלבד.
// ---------------------------------------------------------------------------

export type GuardReason = "quiet_hours" | "conversation_cap" | "daily_cap";

export interface GuardDecision {
  allowed: boolean;
  reason?: GuardReason;
  detail?: string;
}

// השעה הנוכחית (0-23) בשעון ישראל, ללא תלות ב-TZ של השרת.
export function israelHour(now: Date = new Date()): number {
  const s = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jerusalem",
    hour: "numeric",
    hour12: false,
  }).format(now);
  const h = parseInt(s, 10) % 24; // "24" לחצות → 0
  return Number.isFinite(h) ? h : 0;
}

// האם מותר לשלוח כרגע לפי חלון השעות (כולל start, לא כולל end).
// start<end: חלון יום רגיל. start>end: חלון שחוצה חצות. start==end: חלון מלא.
export function withinQuietWindow(startHour: number, endHour: number, now: Date = new Date()): boolean {
  const h = israelHour(now);
  if (startHour === endHour) return true;
  if (startHour < endHour) return h >= startHour && h < endHour;
  return h >= startHour || h < endHour;
}

interface MiniTurn {
  role: string;
  sent?: boolean;
  at?: string;
}

// מספר ההודעות היוצאות שנשלחו בפועל ב-24 השעות האחרונות (role=bot, sent=true).
// תור בוט ללא חותמת-זמן תקינה נספר ליתר ביטחון.
export function outboundInLast24h(transcript: MiniTurn[], now: Date = new Date()): number {
  const since = now.getTime() - 24 * 60 * 60 * 1000;
  let count = 0;
  for (const t of transcript) {
    if (t.role !== "bot" || t.sent !== true) continue;
    const ts = t.at ? Date.parse(t.at) : NaN;
    if (!Number.isFinite(ts) || ts >= since) count++;
  }
  return count;
}

export interface GuardInput {
  now?: Date;
  startHour: number;
  endHour: number;
  messageCount: number; // סה"כ הודעות בשיחה
  maxPerConversation: number;
  transcript: MiniTurn[];
  maxPerDay: number;
}

// הערכת כל המעקות יחד. עוצר על הראשון שנכשל, לפי סדר: שעות → תקרת שיחה → תקרה יומית.
export function evaluateSendGuards(input: GuardInput): GuardDecision {
  const now = input.now ?? new Date();

  if (!withinQuietWindow(input.startHour, input.endHour, now)) {
    return {
      allowed: false,
      reason: "quiet_hours",
      detail: `שעה ${israelHour(now)} מחוץ לחלון ${input.startHour}-${input.endHour}`,
    };
  }
  if (input.maxPerConversation > 0 && input.messageCount >= input.maxPerConversation) {
    return {
      allowed: false,
      reason: "conversation_cap",
      detail: `${input.messageCount}/${input.maxPerConversation}`,
    };
  }
  const sent24 = outboundInLast24h(input.transcript, now);
  if (input.maxPerDay > 0 && sent24 >= input.maxPerDay) {
    return { allowed: false, reason: "daily_cap", detail: `${sent24}/${input.maxPerDay}` };
  }
  return { allowed: true };
}
