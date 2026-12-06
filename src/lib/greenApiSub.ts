// תאריך תפוגת מנוי Green API (וואטסאפ) מאוחסן כמחרוזת "YYYY-MM-DD" בשעון ישראל.
// greenApiDaysLeft מחזיר כמה ימים נשארו עד התפוגה (שלילי = כבר פג), או null אם
// אין תאריך/פורמט לא תקין. עמיד מול אזורי זמן ושעון קיץ: משווים שני תאריכי לוח
// כחצות UTC, ולכן ההפרש הוא תמיד מספר ימים שלם ולא תלוי בשעה ביום.
export function greenApiDaysLeft(expiresOn: string | null | undefined): number | null {
  if (!expiresOn || !/^\d{4}-\d{2}-\d{2}$/.test(expiresOn)) return null;
  const todayIL = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date()); // YYYY-MM-DD
  const diffMs = Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${todayIL}T00:00:00Z`);
  return Math.round(diffMs / 86400000);
}

// סף ההתראה (ימים לפני הסיום) שבו מנוע הבריאות מתחיל להתריע.
export const GREENAPI_SUB_WARN_DAYS = 14;
