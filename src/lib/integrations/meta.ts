import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// Meta (Facebook) Ads adapter — fills the spec items:
//   - "וואטסאפים: כמות התחלות התכתבות ממנהל המודעות"
//   - "2 המודעות החזקות של החודש" (auto)
//   - Auto campaign/audience/ad attribution arrives via Lead Ads payloads.
//
// Requires a per-client Integration row (kind="meta") with config:
//   { adAccountId: "act_XXXX", accessToken: "EAAG..." }
// Connected by the agency in the client's settings (see CONNECTIONS.md).
// ---------------------------------------------------------------------------

interface MetaConfig {
  adAccountId: string;
  accessToken: string;
}

export async function getMetaConfig(clientId: string): Promise<MetaConfig | null> {
  const integration = await prisma.integration.findUnique({
    where: { clientId_kind: { clientId, kind: "meta" } },
  });
  if (!integration || integration.status !== "connected" || !integration.config) {
    return null;
  }
  try {
    const cfg = JSON.parse(integration.config);
    if (cfg.adAccountId && cfg.accessToken) return cfg;
  } catch {}
  return null;
}

/**
 * Pull campaign insights for a month from the Graph API and upsert AdInsight
 * rows: whatsapp conversation starts, leads, spend, impressions per campaign.
 * Also auto-fills the month's Top-2 ads by lead count.
 */
export async function syncMetaInsights(
  clientId: string,
  month: string // "2026-07"
): Promise<{ campaigns: number; topAdsUpdated: boolean }> {
  const cfg = await getMetaConfig(clientId);
  if (!cfg) {
    throw new Error("חיבור Meta לא מוגדר ללקוח (הגדרות ⟵ אינטגרציות)");
  }

  const [y, m] = month.split("-").map(Number);
  const since = `${month}-01`;
  const until = new Date(y, m, 0).toISOString().slice(0, 10); // month end

  const params = new URLSearchParams({
    level: "campaign",
    fields: "campaign_name,spend,impressions,actions",
    time_range: JSON.stringify({ since, until }),
    limit: "100",
    access_token: cfg.accessToken,
  });
  const res = await fetch(
    `https://graph.facebook.com/v19.0/${cfg.adAccountId}/insights?${params}`
  );
  if (!res.ok) {
    const text = await res.text();
    await prisma.integration.update({
      where: { clientId_kind: { clientId, kind: "meta" } },
      data: { status: "error", lastError: text.slice(0, 500) },
    });
    throw new Error(`Meta API שגיאה ${res.status}`);
  }
  const data = (await res.json()) as { data: any[] };

  let count = 0;
  for (const row of data.data ?? []) {
    const actions: { action_type: string; value: string }[] = row.actions ?? [];
    const whatsapp = Number(
      actions.find((a) =>
        a.action_type.includes("messaging_conversation_started")
      )?.value ?? 0
    );
    const leads = Number(
      actions.find((a) => a.action_type === "lead")?.value ?? 0
    );

    await prisma.adInsight.upsert({
      where: {
        clientId_month_source_campaignName: {
          clientId,
          month,
          source: "meta",
          campaignName: row.campaign_name ?? "—",
        },
      },
      create: {
        clientId,
        month,
        source: "meta",
        campaignName: row.campaign_name ?? "—",
        whatsappCount: whatsapp,
        leadsCount: leads,
        spend: Number(row.spend ?? 0),
        impressions: Number(row.impressions ?? 0),
      },
      update: {
        whatsappCount: whatsapp,
        leadsCount: leads,
        spend: Number(row.spend ?? 0),
        impressions: Number(row.impressions ?? 0),
      },
    });
    count++;
  }

  // Auto Top-2 ads of the month by lead count (spec: "2 המודעות החזקות").
  const top = await prisma.adInsight.findMany({
    where: { clientId, month, source: "meta" },
    orderBy: { leadsCount: "desc" },
    take: 2,
  });
  for (let i = 0; i < top.length; i++) {
    const t = top[i];
    const cpl = t.leadsCount > 0 ? (t.spend / t.leadsCount).toFixed(0) : null;
    await prisma.topAd.upsert({
      where: { clientId_month_rank: { clientId, month, rank: i + 1 } },
      create: {
        clientId,
        month,
        rank: i + 1,
        name: t.campaignName,
        platform: "facebook",
        metric: `${t.leadsCount} לידים${cpl ? ` · ${cpl} ₪ לליד` : ""}`,
        notes: "עודכן אוטומטית ממנהל המודעות",
      },
      update: {
        name: t.campaignName,
        metric: `${t.leadsCount} לידים${cpl ? ` · ${cpl} ₪ לליד` : ""}`,
        notes: "עודכן אוטומטית ממנהל המודעות",
      },
    });
  }

  await prisma.integration.update({
    where: { clientId_kind: { clientId, kind: "meta" } },
    data: { lastSyncAt: new Date(), lastError: null, status: "connected" },
  });

  return { campaigns: count, topAdsUpdated: top.length > 0 };
}

// ---------------------------------------------------------------------------
// שלב 2 — משיכת הוצאת מדיה *יומית* פר-קמפיין (time_increment=1) והזרמתה למנוע
// המשותף (recordDailySpend) שמנרמל לפרויקט. הגישה: טוקן System User גלובלי
// (env META_ADS_TOKEN, ads_read) שקורא את כל חשבונות המודעות שב-BM של אפולו;
// אפשר לדרוס פר-לקוח בטוקן ששמור בשורת ה-Integration. ה-adAccountId נשמר
// פר-לקוח. ראו SPEC.md "תכנון שלב 2". אין כאן נירמול/מיפוי — זה ב-adSpend.ts.
// ---------------------------------------------------------------------------

const META_GRAPH = "https://graph.facebook.com/v19.0";

export interface MetaSpendCreds {
  adAccountId: string;
  token: string;
}

/**
 * מזהה חשבון המודעות (פר-לקוח, חובה) + טוקן: טוקן פרטי בשורת ה-Integration אם
 * קיים, אחרת הטוקן הגלובלי (System User) מ-env. מחזיר null אם אין adAccountId
 * או שאין טוקן זמין בכלל (אז פשוט מדלגים על הלקוח).
 */
export async function getMetaSpendCreds(clientId: string): Promise<MetaSpendCreds | null> {
  const integration = await prisma.integration.findUnique({
    where: { clientId_kind: { clientId, kind: "meta" } },
  });
  if (!integration || !integration.config) return null;
  let cfg: { adAccountId?: string; accessToken?: string } = {};
  try {
    cfg = JSON.parse(integration.config);
  } catch {
    return null;
  }
  if (!cfg.adAccountId) return null;
  const token = cfg.accessToken || process.env.META_ADS_TOKEN || "";
  if (!token) return null;
  return { adAccountId: cfg.adAccountId, token };
}

/** האם קיים טוקן הוצאות כלשהו (גלובלי) — לדילוג זול בקרון. */
export function metaSpendEnabled(): boolean {
  return Boolean(process.env.META_ADS_TOKEN);
}

/**
 * מושך הוצאה יומית פר-קמפיין לטווח תאריכים (כולל) ומזרים ל-recordDailySpend.
 * מעמד בלולאת paging (שורה לכל קמפיין×יום → מתרבה מהר). התאריכים ל-time_range
 * מתפרשים בטיימזון של חשבון המודעות (לרוב Asia/Jerusalem כאן).
 */
export async function syncMetaDailySpend(
  clientId: string,
  sinceKey: string, // "YYYY-MM-DD" כולל
  untilKey: string // "YYYY-MM-DD" כולל
): Promise<{ rows: number; days: number }> {
  const { recordDailySpend } = await import("@/lib/adSpend");
  const creds = await getMetaSpendCreds(clientId);
  if (!creds) throw new Error("חשבון מודעות מטא לא מוגדר ללקוח (הגדרות ⟵ אינטגרציות)");

  const params = new URLSearchParams({
    level: "campaign",
    fields: "campaign_id,campaign_name,spend,impressions,actions",
    time_increment: "1",
    time_range: JSON.stringify({ since: sinceKey, until: untilKey }),
    limit: "200",
    access_token: creds.token,
  });
  let url: string | null = `${META_GRAPH}/${creds.adAccountId}/insights?${params}`;

  let rows = 0;
  const seenDays = new Set<string>();
  let guard = 0;
  while (url && guard++ < 50) {
    const res: Response = await fetch(url);
    if (!res.ok) {
      const text = await res.text();
      await prisma.integration
        .update({
          where: { clientId_kind: { clientId, kind: "meta" } },
          data: { status: "error", lastError: text.slice(0, 500) },
        })
        .catch(() => {});
      throw new Error(`Meta API שגיאה ${res.status}`);
    }
    const data = (await res.json()) as { data?: any[]; paging?: { next?: string } };
    for (const row of data.data ?? []) {
      const date: string | undefined = row.date_start; // "YYYY-MM-DD"
      if (!date) continue;
      const actions: { action_type: string; value: string }[] = row.actions ?? [];
      const leads = Number(actions.find((a) => a.action_type === "lead")?.value ?? 0);
      await recordDailySpend({
        clientId,
        source: "meta",
        date,
        campaignName: row.campaign_name ?? "—",
        externalId: row.campaign_id ?? null,
        spend: Number(row.spend ?? 0),
        impressions: Number(row.impressions ?? 0),
        leads,
      });
      seenDays.add(date);
      rows++;
    }
    url = data.paging?.next ?? null;
  }

  await prisma.integration
    .update({
      where: { clientId_kind: { clientId, kind: "meta" } },
      data: { lastSyncAt: new Date(), lastError: null },
    })
    .catch(() => {});

  return { rows, days: seenDays.size };
}
