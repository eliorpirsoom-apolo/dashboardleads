// ---------------------------------------------------------------------------
// Israel-timezone helpers. The server runs in UTC (Vercel), so every
// "today" / "this month" boundary must be computed in Asia/Jerusalem
// explicitly — otherwise evening hours drift into the wrong day.
// ---------------------------------------------------------------------------

export const IL_TZ = "Asia/Jerusalem";

/** Date parts of `d` as seen in Israel. */
function ilParts(d: Date): { y: number; m: number; day: number } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: IL_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const [y, m, day] = fmt.format(d).split("-").map(Number);
  return { y, m, day };
}

/** UTC offset (ms) of Israel at the given instant (handles DST). */
function ilOffsetMs(d: Date): number {
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
  const il = new Date(d.toLocaleString("en-US", { timeZone: IL_TZ }));
  return il.getTime() - utc.getTime();
}

/** Start of the Israeli calendar day containing `now` (as a UTC instant). */
export function ilDayStart(now = new Date()): Date {
  const { y, m, day } = ilParts(now);
  const utcMidnight = Date.UTC(y, m - 1, day);
  return new Date(utcMidnight - ilOffsetMs(now));
}

export function ilDayEnd(now = new Date()): Date {
  return new Date(ilDayStart(now).getTime() + 24 * 60 * 60 * 1000);
}

/**
 * UTC instant for Israel-local `hour`:00 on the Israeli calendar day of `base`
 * shifted by `dayDelta` days. e.g. ilDateAtHour(meeting, -1, 18) = 18:00 שעון
 * ישראל ביום שלפני הפגישה. מטפל ב-DST ובגלישת חודש/שנה דרך Date.UTC.
 */
export function ilDateAtHour(base: Date, dayDelta: number, hour: number): Date {
  const { y, m, day } = ilParts(base);
  const naive = Date.UTC(y, m - 1, day + dayDelta, hour, 0, 0);
  return new Date(naive - ilOffsetMs(new Date(naive)));
}

/** Start of the Israeli calendar month containing `now`. */
export function ilMonthStart(now = new Date()): Date {
  const { y, m } = ilParts(now);
  const utcFirst = Date.UTC(y, m - 1, 1);
  return new Date(utcFirst - ilOffsetMs(now));
}

/** "2026-07" for the Israeli month containing `now`. */
export function ilMonthKey(now = new Date()): string {
  const { y, m } = ilParts(now);
  return `${y}-${String(m).padStart(2, "0")}`;
}

/** "2026-07-15" for the Israeli day containing `now`. */
export function ilDateKey(now = new Date()): string {
  const { y, m, day } = ilParts(now);
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Start of the Israeli work-week (Sunday 00:00 IL) containing `now`, as a UTC
 * instant. The studio board treats Sunday→Saturday as one week.
 */
export function ilWeekStart(now = new Date()): Date {
  const { y, m, day } = ilParts(now);
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // 0 = ראשון
  const sundayUtcMidnight = Date.UTC(y, m - 1, day - dow);
  return new Date(sundayUtcMidnight - ilOffsetMs(now));
}

/**
 * Label of the Israeli work-week containing `now`, e.g. "22.11 – 28.11"
 * (Sunday – Saturday). Matches the format shown on the studio board.
 */
export function ilWeekLabel(now = new Date()): string {
  const start = ilWeekStart(now);
  const end = new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000);
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat("he-IL", { timeZone: IL_TZ, day: "2-digit", month: "2-digit" }).format(d);
  return `${fmt(start)} – ${fmt(end)}`;
}

/**
 * Canonical week bucket key: the Sunday of the Israeli work-week as UTC
 * midnight of that calendar date. DST-independent (no offset applied), so
 * equality comparisons and `+7 days` stay exact — use this to tag records
 * with a week, not `ilWeekStart`.
 */
export function ilWeekStartUTC(now = new Date()): Date {
  const { y, m, day } = ilParts(now);
  const dow = new Date(Date.UTC(y, m - 1, day)).getUTCDay(); // 0 = ראשון
  return new Date(Date.UTC(y, m - 1, day - dow));
}

/** "23.11 – 29.11" for a canonical weekStart (from `ilWeekStartUTC`). */
export function weekRangeLabel(weekStartUtc: Date): string {
  const end = new Date(weekStartUtc.getTime() + 6 * 24 * 60 * 60 * 1000);
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", day: "2-digit", month: "2-digit" }).format(d);
  return `${fmt(weekStartUtc)} – ${fmt(end)}`;
}
