import { NextResponse } from "next/server";
import { runHealthCheck, touchCronHeartbeat } from "@/lib/health";

export const dynamic = "force-dynamic";
// הבדיקה המלאה אורכת ~45ש׳ (בדיקות ההתאמה מול מטא לבדן ~30ש׳), וכל האטה
// בתלות חיצונית (למשל Green API בזמן תקלה) דחפה אותה מעבר ל-60ש׳ → Vercel הרג
// את הריצה לפני חתימת הדופק, וה-watchdog התריע "קרון הבריאות לא רץ". תקציב
// רחב (Pro עד 300ש׳) נותן מרווח כך שהריצה תמיד מסתיימת וחותמת דופק.
export const maxDuration = 300;

// בדיקת בריאות מלאה — פעמיים ביום (vercel.json). תקלות → וואטסאפ + מייל.

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await runHealthCheck();
  // חותמים heartbeat רק אחרי שהבדיקה הסתיימה — אם runHealthCheck זרק/נתקע,
  // ה-heartbeat יישאר ישן וה-watchdog יתריע (במקום "תקין" כוזב).
  await touchCronHeartbeat("health");
  return NextResponse.json(result);
}
