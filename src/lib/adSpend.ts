import { prisma } from "./prisma";
import { ilDateKey } from "./time";

// ---------------------------------------------------------------------------
// שלב 2 — המנוע המשותף להוצאת מדיה יומית (מטא/גוגל), אגנוסטי לפלטפורמה.
//   1. מנוע ייחוס: קמפיין→פרויקט, נלמד מהלידים ההיסטוריים (או ידני).
//   2. קליטה: upsert של שורת הוצאה יומית פר-קמפיין, מנורמלת לפרויקט.
//   3. שאילתות: סכום הוצאה לפרויקט בטווח (לדוח) + הוצאה לא-משויכת (להתראה).
// מקורות ההוצאה (מטא/גוגל) מזרימים לכאן את הנתונים — אין כאן קריאות API.
// ראו SPEC.md "תכנון שלב 2".
// ---------------------------------------------------------------------------

export type AdSource = "meta" | "google";

// ערוצי הליד (Lead.channel) שתואמים למקור הוצאה — לצורך הלמידה מהלידים.
function channelsForSource(source: string): string[] {
  return source === "google" ? ["google"] : ["facebook", "instagram"];
}

/**
 * לומד איזה פרויקט תואם לקמפיין, מתוך הלידים ההיסטוריים: הפרויקט הדומיננטי
 * (הכי הרבה לידים; שובר-שוויון = הליד האחרון) מבין הלידים עם אותו campaignLabel.
 * מחזיר projectId או null אם אין עדיין לידים משויכים לקמפיין הזה.
 */
export async function learnCampaignProjectId(
  clientId: string,
  source: string,
  campaignName: string
): Promise<string | null> {
  const channels = channelsForSource(source);
  const groups = await prisma.lead.groupBy({
    by: ["projectId"],
    where: {
      clientId,
      campaignLabel: campaignName,
      projectId: { not: null },
      // התאמה לפי שם הקמפיין; הערוץ סינון רך (לא מפיל לידים עם channel ריק).
      OR: [{ channel: { in: channels } }, { channel: null }],
    },
    _count: { _all: true },
    _max: { receivedAt: true },
  });
  if (groups.length === 0) return null;
  groups.sort((a, b) => {
    const byCount = (b._count?._all ?? 0) - (a._count?._all ?? 0);
    if (byCount !== 0) return byCount;
    return (b._max?.receivedAt?.getTime() ?? 0) - (a._max?.receivedAt?.getTime() ?? 0);
  });
  return groups[0].projectId ?? null;
}

/**
 * מחזיר את הפרויקט המשויך לקמפיין. שיוך ידני (manual) תמיד גובר. שיוך אוטומטי
 * נשמר במפה לשימוש חוזר; אם עדיין לא נמצא (null) — מנסה ללמוד שוב בכל קריאה
 * (אולי נכנסו לידים מאז). מעדכן/יוצר את שורת המיפוי בהתאם.
 */
export async function resolveCampaignProjectId(
  clientId: string,
  source: string,
  campaignName: string
): Promise<string | null> {
  const existing = await prisma.campaignProjectMap.findUnique({
    where: { clientId_source_campaignName: { clientId, source, campaignName } },
  });

  if (existing) {
    if (existing.manual) return existing.projectId ?? null;
    if (existing.projectId) return existing.projectId;
    // שיוך אוטומטי שעדיין ריק — ננסה ללמוד שוב.
    const relearned = await learnCampaignProjectId(clientId, source, campaignName);
    if (relearned) {
      await prisma.campaignProjectMap.update({
        where: { id: existing.id },
        data: { projectId: relearned },
      });
    }
    return relearned;
  }

  const learned = await learnCampaignProjectId(clientId, source, campaignName);
  try {
    await prisma.campaignProjectMap.create({
      data: { clientId, source, campaignName, projectId: learned, manual: false },
    });
  } catch {
    // מרוץ: שורה נוצרה במקביל — לא נורא, נשתמש בערך שנלמד.
  }
  return learned;
}

/** שיוך ידני של קמפיין לפרויקט (override). manual=true → הלומד לא ידרוס. */
export async function setCampaignProjectManual(
  clientId: string,
  source: string,
  campaignName: string,
  projectId: string | null
) {
  await prisma.campaignProjectMap.upsert({
    where: { clientId_source_campaignName: { clientId, source, campaignName } },
    create: { clientId, source, campaignName, projectId, manual: true },
    update: { projectId, manual: true },
  });
  // מיישר גם את שורות ההוצאה הקיימות של הקמפיין הזה.
  await prisma.dailyAdSpend.updateMany({
    where: { clientId, source, campaignName },
    data: { projectId },
  });
}

export interface DailySpendInput {
  clientId: string;
  source: AdSource;
  date: string; // "YYYY-MM-DD" (שעון ישראל)
  campaignName: string;
  externalId?: string | null;
  spend: number;
  impressions?: number;
  leads?: number;
  currency?: string;
}

/** קולט/מעדכן שורת הוצאה יומית פר-קמפיין, עם נירמול לפרויקט דרך מנוע הייחוס. */
export async function recordDailySpend(input: DailySpendInput) {
  const projectId = await resolveCampaignProjectId(input.clientId, input.source, input.campaignName);
  return prisma.dailyAdSpend.upsert({
    where: {
      clientId_source_date_campaignName: {
        clientId: input.clientId,
        source: input.source,
        date: input.date,
        campaignName: input.campaignName,
      },
    },
    create: {
      clientId: input.clientId,
      source: input.source,
      date: input.date,
      campaignName: input.campaignName,
      externalId: input.externalId ?? null,
      projectId,
      spend: input.spend,
      impressions: input.impressions ?? 0,
      leads: input.leads ?? 0,
      currency: input.currency ?? "ILS",
    },
    update: {
      externalId: input.externalId ?? null,
      projectId,
      spend: input.spend,
      impressions: input.impressions ?? 0,
      leads: input.leads ?? 0,
      currency: input.currency ?? "ILS",
    },
  });
}

// ה-`to` בלעדי (כמו reportPeriod): היום האחרון שנכלל = to פחות מילישנייה.
function rangeKeys(from: Date, to: Date): { fromKey: string; lastKey: string } {
  return { fromKey: ilDateKey(from), lastKey: ilDateKey(new Date(to.getTime() - 1)) };
}

/** סכום הוצאת המדיה לפרויקט בטווח (יומי=אתמול, שבועי=7 ימים). */
export async function spendForProjectRange(
  projectId: string,
  from: Date,
  to: Date,
  source?: AdSource
): Promise<number> {
  const { fromKey, lastKey } = rangeKeys(from, to);
  const agg = await prisma.dailyAdSpend.aggregate({
    _sum: { spend: true },
    where: { projectId, date: { gte: fromKey, lte: lastKey }, ...(source ? { source } : {}) },
  });
  return agg._sum.spend ?? 0;
}

/** האם יש בכלל נתוני הוצאה יומית לפרויקט בטווח (קובע אם להציג API או נפילה לידני). */
export async function hasDailySpendForProject(projectId: string, from: Date, to: Date): Promise<boolean> {
  const { fromKey, lastKey } = rangeKeys(from, to);
  const n = await prisma.dailyAdSpend.count({
    where: { projectId, date: { gte: fromKey, lte: lastKey } },
  });
  return n > 0;
}

/** הוצאה שעדיין לא שויכה לפרויקט, בטווח — לצורך התראה/מסך שיוך ידני. */
export async function unattributedSpendRange(clientId: string, from: Date, to: Date): Promise<number> {
  const { fromKey, lastKey } = rangeKeys(from, to);
  const agg = await prisma.dailyAdSpend.aggregate({
    _sum: { spend: true },
    where: { clientId, projectId: null, date: { gte: fromKey, lte: lastKey } },
  });
  return agg._sum.spend ?? 0;
}
