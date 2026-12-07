import { prisma } from "@/lib/prisma";
import { openSecret } from "@/lib/secretBox";
import { GRAPH } from "@/lib/integrations/metaLeads";
import { ilDateKey } from "@/lib/time";

// ---------------------------------------------------------------------------
// תוכן סושיאל — פאזה A: משיכת הפוסטים שכבר פורסמו בעמוד הפייסבוק ובחשבון
// האינסטגרם של הלקוח, והזרמתם ל-SocialPost (source=facebook/instagram). מנצל
// את טוקן הדף המוצפן של "תיבת המענה" (SocialAccount) — ללא App Review נוסף.
// upsert לפי (clientId, source, externalId) → אין כפילויות בהרצות חוזרות.
// ראו SPEC.md "מודול תוכן סושיאל — חיבור לפלטפורמות".
// ---------------------------------------------------------------------------

export interface ContentSyncResult {
  facebook: number;
  instagram: number;
  errors: string[];
}

type Source = "facebook" | "instagram";

// הזנה/עדכון של פוסט שנמשך. ידני (source=manual, externalId=null) אינו נוגע בזה.
async function recordPost(opts: {
  clientId: string;
  source: Source;
  externalId: string;
  date: string; // "YYYY-MM-DD" (שעון ישראל)
  caption: string | null;
  permalink: string | null;
  mediaUrl: string | null;
}): Promise<void> {
  const channel = opts.source === "facebook" ? { facebook: true } : { instagram: true };
  const mediaUrls = opts.mediaUrl ? JSON.stringify([opts.mediaUrl]) : null;
  const existing = await prisma.socialPost.findFirst({
    where: { clientId: opts.clientId, source: opts.source, externalId: opts.externalId },
    select: { id: true },
  });
  if (existing) {
    await prisma.socialPost.update({
      where: { id: existing.id },
      data: { date: opts.date, caption: opts.caption, permalink: opts.permalink, mediaUrls, ...channel },
    });
  } else {
    await prisma.socialPost.create({
      data: {
        clientId: opts.clientId,
        source: opts.source,
        externalId: opts.externalId,
        date: opts.date,
        caption: opts.caption,
        permalink: opts.permalink,
        mediaUrls,
        ...channel,
      },
    });
  }
}

// ISO (created_time/timestamp מ-Graph) → "YYYY-MM-DD" בשעון ישראל.
function toDateKey(iso: string | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return ilDateKey(d);
}

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(String(msg).slice(0, 200));
  }
  return data;
}

// משיכת הפוסטים שפורסמו בעמוד הפייסבוק.
async function syncFacebook(clientId: string, pageId: string, token: string): Promise<number> {
  const fields = "id,created_time,message,story,permalink_url,full_picture";
  const url = `${GRAPH}/${pageId}/published_posts?fields=${fields}&limit=50&access_token=${encodeURIComponent(token)}`;
  const data = await fetchJson(url);
  let n = 0;
  for (const p of data.data ?? []) {
    const date = toDateKey(p.created_time);
    if (!date) continue;
    await recordPost({
      clientId,
      source: "facebook",
      externalId: String(p.id),
      date,
      caption: (p.message || p.story || null) as string | null,
      permalink: p.permalink_url ?? null,
      mediaUrl: p.full_picture ?? null,
    });
    n++;
  }
  return n;
}

// משיכת המדיה שפורסמה בחשבון האינסטגרם העסקי (דרך טוקן הדף).
async function syncInstagram(clientId: string, igUserId: string, token: string): Promise<number> {
  const fields = "id,caption,timestamp,permalink,media_url,thumbnail_url,media_type";
  const url = `${GRAPH}/${igUserId}/media?fields=${fields}&limit=50&access_token=${encodeURIComponent(token)}`;
  const data = await fetchJson(url);
  let n = 0;
  for (const m of data.data ?? []) {
    const date = toDateKey(m.timestamp);
    if (!date) continue;
    // לווידאו אין media_url מתאים לתצוגה — נשתמש ב-thumbnail.
    const media = m.media_type === "VIDEO" ? m.thumbnail_url || m.media_url : m.media_url;
    await recordPost({
      clientId,
      source: "instagram",
      externalId: String(m.id),
      date,
      caption: m.caption ?? null,
      permalink: m.permalink ?? null,
      mediaUrl: media ?? null,
    });
    n++;
  }
  return n;
}

interface PageConn {
  pageId: string;
  pageName: string;
  token: string;
  igUserId: string | null; // IG נמשך רק כשיש instagram_basic (חיבור תיבת מענה)
}

/**
 * כל עמודי הפייסבוק של הלקוח שיש לנו טוקן קריא עבורם — משני סוגי החיבור:
 *  1. תיבת מענה (SocialAccount): טוקן מוצפן + חשבון IG מקושר (עדיף — מאפשר גם IG).
 *  2. Lead Ads (MetaPage): טוקן גלוי, פייסבוק בלבד (אין instagram_basic).
 * דה-דופ לפי pageId (חיבור תיבת-מענה גובר כי הוא מביא גם אינסטגרם).
 */
async function collectPages(clientId: string): Promise<{ pages: PageConn[]; errors: string[] }> {
  const errors: string[] = [];
  const byId = new Map<string, PageConn>();

  const social = await prisma.socialAccount.findMany({ where: { clientId, active: true } });
  for (const acc of social) {
    try {
      const token = openSecret(acc.pageTokenEnc, "social-page-token");
      byId.set(acc.pageId, { pageId: acc.pageId, pageName: acc.pageName, token, igUserId: acc.igUserId });
    } catch {
      errors.push(`${acc.pageName}: הטוקן השמור (תיבת מענה) לא ניתן לפענוח — יש לחבר מחדש`);
    }
  }

  const metaPages = await prisma.metaPage.findMany({ where: { clientId, active: true } });
  for (const mp of metaPages) {
    if (byId.has(mp.pageId)) continue; // כבר מכוסה ע״י חיבור תיבת-מענה (כולל IG)
    byId.set(mp.pageId, { pageId: mp.pageId, pageName: mp.pageName, token: mp.pageToken, igUserId: null });
  }

  return { pages: [...byId.values()], errors };
}

/**
 * מסנכרן את התוכן שפורסם בכל עמודי הלקוח (תיבת מענה + Lead Ads): פוסטים של
 * פייסבוק מכל עמוד, ומדיה של אינסטגרם רק מעמודים שחוברו בתיבת המענה (יש IG).
 * מחזיר ספירות ושגיאות פר-ערוץ.
 */
export async function syncPublishedContent(clientId: string): Promise<ContentSyncResult> {
  const result: ContentSyncResult = { facebook: 0, instagram: 0, errors: [] };
  const { pages, errors } = await collectPages(clientId);
  result.errors.push(...errors);
  for (const pg of pages) {
    try {
      result.facebook += await syncFacebook(clientId, pg.pageId, pg.token);
    } catch (err) {
      result.errors.push(`${pg.pageName} (פייסבוק): ${String((err as Error)?.message ?? err).slice(0, 180)}`);
    }
    if (pg.igUserId) {
      try {
        result.instagram += await syncInstagram(clientId, pg.igUserId, pg.token);
      } catch (err) {
        result.errors.push(`${pg.pageName} (אינסטגרם): ${String((err as Error)?.message ?? err).slice(0, 180)}`);
      }
    }
  }
  return result;
}

/** מזהי הלקוחות שיש להם עמוד פייסבוק מחובר כלשהו (תיבת מענה או Lead Ads). */
export async function clientsWithConnectedPages(): Promise<string[]> {
  const [social, metaPages] = await Promise.all([
    prisma.socialAccount.findMany({ where: { active: true }, select: { clientId: true }, distinct: ["clientId"] }),
    prisma.metaPage.findMany({ where: { active: true }, select: { clientId: true }, distinct: ["clientId"] }),
  ]);
  return [...new Set([...social.map((r) => r.clientId), ...metaPages.map((r) => r.clientId)])];
}
