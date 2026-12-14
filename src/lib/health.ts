import { prisma } from "./prisma";
import { sendMessage, emailConfigured, smsConfigured } from "./messaging";
import { whatsappConfigured } from "./whatsapp";
import { greenApiDaysLeft, GREENAPI_SUB_WARN_DAYS } from "./greenApiSub";
import { r2Configured, putObject, getObject, deleteObject } from "./storage";
import crypto from "crypto";

// ---------------------------------------------------------------------------
// מנוע בריאות המערכת — בדיקת QA מקיפה שרצה פעמיים ביום (וגם ידנית):
// DB, אתר, קרונים (דופק), קליטת לידים מקצה-לקצה, פייסבוק, וואטסאפ, מייל,
// SMS, תמלול, R2, OpenAI, SUMIT. תקלה → וואטסאפ + מייל לבעלים, עם dedup
// (התראה בפתיחה, תזכורת יומית כל עוד פתוחה, והודעת "נפתר" בסגירה).
// ---------------------------------------------------------------------------

const ALERT_PHONE = process.env.HEALTH_ALERT_PHONE || "0542166156";
const ALERT_EMAIL = process.env.HEALTH_ALERT_EMAIL || "eliorbucris@gmail.com";
const GRAPH = "https://graph.facebook.com/v21.0";
const BASE = (process.env.APP_BASE_URL || "https://app.apolloadv.co.il").replace(/\/$/, "");

// מגבלת קצב של מטא ל-API של leadgen (#80005) — זמנית ולא אובדן לידים: הלידים
// ממשיכים להיכנס דרך הוובהוק בזמן אמת. בבדיקות הבריאות מתייחסים אליה כדילוג,
// לא ככשל שמתריע, כדי לא להקפיץ התראת שווא (הלידים בפועל נקלטים).
function isMetaRateLimit(x: unknown): boolean {
  const s = typeof x === "string" ? x : JSON.stringify(x ?? "");
  return /\b80005\b/.test(s) || /too many leadgen api calls|rate limit|calls to this Page/i.test(s);
}

// לקוח נסתר לבדיקת צינור הקליטה מקצה-לקצה (active=false — לא מפריע ברשימות).
const SYNTH_CLIENT_NAME = "🩺 בדיקות מערכת — אוטומטי";

export type HealthStatus = "ok" | "warn" | "fail";

export interface HealthResult {
  key: string;
  label: string;
  status: HealthStatus;
  detail?: string;
  ms?: number;
}

// --- דופק קרונים -------------------------------------------------------------

export async function touchCronHeartbeat(id: string, note?: string): Promise<void> {
  try {
    await prisma.cronHeartbeat.upsert({
      where: { id },
      update: { lastRunAt: new Date(), note: note ?? null },
      create: { id, note: note ?? null },
    });
  } catch {
    /* דופק לעולם לא מפיל קרון */
  }
}

// --- מסגרת הרצה --------------------------------------------------------------

async function run(
  key: string,
  label: string,
  fn: () => Promise<Omit<HealthResult, "key" | "label" | "ms">>
): Promise<HealthResult> {
  const t0 = Date.now();
  try {
    const r = await fn();
    return { key, label, ...r, ms: Date.now() - t0 };
  } catch (err) {
    return {
      key,
      label,
      status: "fail",
      detail: String((err as Error)?.message ?? err).slice(0, 200),
      ms: Date.now() - t0,
    };
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what}: לא ענה תוך ${ms / 1000} שניות`)), ms)),
  ]);
}

// --- הבדיקות -----------------------------------------------------------------

async function checkDb(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  const t0 = Date.now();
  await prisma.$queryRaw`SELECT 1`;
  const ms = Date.now() - t0;
  if (ms > 3000) return { status: "warn", detail: `זמן תגובה איטי: ${ms}ms` };
  return { status: "ok", detail: `${ms}ms` };
}

async function checkSite(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  // POST לטוקן קליטה לא-קיים: 404 = האפליקציה וה-DB חיים; 5xx = תקלה.
  const res = await withTimeout(
    fetch(`${BASE}/api/intake/health-probe-bogus`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }),
    10000,
    "האתר"
  );
  if (res.status === 404) return { status: "ok" };
  if (res.status >= 500) return { status: "fail", detail: `האתר מחזיר ${res.status}` };
  return { status: "warn", detail: `תשובה לא צפויה: ${res.status}` };
}

async function checkCrons(): Promise<HealthResult[]> {
  const rules: { id: string; label: string; maxMin: number; sev: HealthStatus; quietUntilFirstRun?: boolean }[] = [
    { id: "reminders", label: "קרון תזכורות", maxMin: 15, sev: "fail" },
    { id: "meta-pull", label: "קרון משיכת לידים מפייסבוק", maxMin: 15, sev: "fail" },
    { id: "transcribe", label: "קרון הקלטות ותמלול", maxMin: 15, sev: "fail" },
    // Fallback קליטת וואטסאפ (polling) — גיבוי ל-webhook; warn בלבד כי checkGreenApi מכסה את בריאות ה-WA עצמה.
    { id: "wa-poll", label: "קרון fallback וואטסאפ (polling)", maxMin: 20, sev: "warn", quietUntilFirstRun: true },
    { id: "sumit", label: "קרון סנכרון SUMIT", maxMin: 45, sev: "warn" },
    // גיבוי שבועי (ראשון 05:00) — התראה אם עברו 8 ימים בלי גיבוי מוצלח.
    { id: "backup", label: "גיבוי שבועי ל-R2", maxMin: 8 * 24 * 60, sev: "warn", quietUntilFirstRun: true },
  ];
  const beats = await prisma.cronHeartbeat.findMany();
  const byId = new Map(beats.map((b) => [b.id, b]));
  return rules.map((r) => {
    const beat = byId.get(r.id);
    if (!beat) {
      if (r.quietUntilFirstRun) {
        return {
          key: `cron:${r.id}`,
          label: r.label,
          status: "ok" as HealthStatus,
          detail: "טרם רץ — הריצה הראשונה מתוזמנת",
        };
      }
      return {
        key: `cron:${r.id}`,
        label: r.label,
        status: "warn" as HealthStatus,
        detail: "טרם נרשם דופק (נרשם אוטומטית מהריצה הראשונה אחרי הפריסה)",
      };
    }
    const ageMin = Math.round((Date.now() - beat.lastRunAt.getTime()) / 60000);
    if (ageMin > r.maxMin) {
      return {
        key: `cron:${r.id}`,
        label: r.label,
        status: r.sev,
        detail: `לא רץ כבר ${ageMin} דקות (מקסימום תקין: ${r.maxMin})`,
      };
    }
    return { key: `cron:${r.id}`, label: r.label, status: "ok" as HealthStatus, detail: `רץ לפני ${ageMin} דק'` };
  });
}

async function checkGreenApi(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  if (!whatsappConfigured()) return { status: "fail", detail: "GREENAPI_ID_INSTANCE/API_TOKEN חסרים" };
  const id = process.env.GREENAPI_ID_INSTANCE!;
  const token = process.env.GREENAPI_API_TOKEN!;
  const base = (process.env.GREENAPI_API_URL || "https://api.green-api.com").replace(/\/$/, "");
  // ה-API של גרין מחזיר לפעמים 404/5xx רגעי גם כשהמופע תקין — ניסיון שני
  // אחרי 3 שניות לפני שמכריזים תקלה (מניעת התראות שווא בדוח הבוקר).
  const probe = () =>
    withTimeout(fetch(`${base}/waInstance${id}/getStateInstance/${token}`, { cache: "no-store" }), 10000, "Green API");
  let res = await probe().catch(() => null);
  if (!res || !res.ok) {
    await new Promise((r) => setTimeout(r, 3000));
    res = await probe();
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { status: "fail", detail: `Green API HTTP ${res.status}` };
  if (data.stateInstance !== "authorized") {
    return { status: "fail", detail: `מופע וואטסאפ במצב "${data.stateInstance}" — נדרש סריקת QR/חיבור מחדש` };
  }
  return { status: "ok" };
}

// תפוגת מנוי Green API — התראה יזומה לפני שהמנוי נגמר (המשרד מזין את התאריך
// ידנית בהגדרות בכל חידוש). ⚠️ מ-14 יום לפני, ❌ אם כבר פג. אין תאריך = שקט
// (החיווי בהגדרות מזכיר להזין), כדי לא להתריע ללא צורך.
async function checkGreenApiSub(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  if (!whatsappConfigured()) return { status: "ok" };
  const cfg = await prisma.aiAgentConfig.findUnique({
    where: { key: "task-capture" },
    select: { greenApiExpiresOn: true },
  });
  const exp = cfg?.greenApiExpiresOn ?? null;
  if (!exp) return { status: "ok" };
  const days = greenApiDaysLeft(exp);
  if (days === null) return { status: "ok" };
  if (days < 0) {
    return { status: "fail", detail: `מנוי Green API פג (${exp}) — חדשו בקונסולה ועדכנו את התאריך בהגדרות` };
  }
  if (days <= GREENAPI_SUB_WARN_DAYS) {
    return { status: "warn", detail: `מנוי Green API מסתיים בעוד ${days} ימים (${exp}) — מומלץ לחדש מראש` };
  }
  return { status: "ok" };
}

async function checkEmail(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  if (!emailConfigured()) return { status: "fail", detail: "SMTP לא מוגדר (SMTP_HOST/USER)" };
  const nodemailer = (await import("nodemailer")).default;
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
      : undefined,
  });
  await withTimeout(transport.verify(), 10000, "שרת המייל");
  return { status: "ok" };
}

async function checkSms(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  if (!smsConfigured()) {
    return { status: "warn", detail: "SMS לא מוגדר (MULTISEND_USER/PASSWORD)" };
  }
  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const failed = await prisma.message.count({
    where: { channel: "sms", status: "failed", createdAt: { gte: twelveHoursAgo } },
  });
  if (failed > 0) return { status: "warn", detail: `${failed} הודעות SMS נכשלו ב-12 השעות האחרונות` };
  return { status: "ok" };
}

async function checkOpenAi(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  if (!process.env.OPENAI_API_KEY) return { status: "fail", detail: "OPENAI_API_KEY חסר — אין תמלול/סוכן" };
  const res = await withTimeout(
    fetch("https://api.openai.com/v1/models?limit=1", {
      cache: "no-store",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    }),
    10000,
    "OpenAI"
  );
  if (res.status === 401) return { status: "fail", detail: "מפתח OpenAI לא תקין (401)" };
  if (!res.ok) return { status: "warn", detail: `OpenAI מחזיר ${res.status}` };
  return { status: "ok" };
}

async function checkR2(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  if (!r2Configured()) return { status: "fail", detail: "R2 לא מוגדר — הקלטות שיחה לא יישמרו" };
  const key = `health/probe-${crypto.randomBytes(6).toString("hex")}.txt`;
  await withTimeout(putObject(key, Buffer.from("health-probe"), "text/plain"), 15000, "R2 כתיבה");
  const buf = await withTimeout(getObject(key), 15000, "R2 קריאה");
  await deleteObject(key).catch(() => {});
  if (buf.toString() !== "health-probe") return { status: "fail", detail: "R2: הקובץ שנקרא שונה מהקובץ שנכתב" };
  return { status: "ok" };
}

async function checkTranscription(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const [stuck, failed] = await Promise.all([
    prisma.lead.count({
      where: { kind: "call", callTranscriptStatus: "pending", createdAt: { lt: twoHoursAgo } },
    }),
    prisma.lead.count({
      where: { kind: "call", callTranscriptStatus: "failed", updatedAt: { gte: twelveHoursAgo } },
    }),
  ]);
  if (stuck > 5) return { status: "fail", detail: `${stuck} שיחות תקועות בתמלול מעל שעתיים` };
  if (stuck > 0) return { status: "warn", detail: `${stuck} שיחות ממתינות לתמלול מעל שעתיים` };
  if (failed >= 3) return { status: "warn", detail: `${failed} תמלולים נכשלו ב-12 השעות האחרונות` };
  return { status: "ok" };
}

// סנכרון יומן סטודיו: משימות מתוזמנות שתקועות ב"ממתין לסנכרון"/"חסום" מעל
// חצי שעה, וחיבורי יומן שנוטרלו (טוקן פג) — כדי שצהוב אילם לא יישאר אילם.
async function checkStudioGcal(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  const halfHourAgo = new Date(Date.now() - 30 * 60_000);
  const [stuck, deadConns] = await Promise.all([
    prisma.designTask.findMany({
      where: {
        status: { not: "approved" },
        designerId: { not: null },
        scheduledAt: { not: null },
        gcalState: { in: ["pending", "blocked"] },
        gcalCheckedAt: { lt: halfHourAgo },
      },
      select: { title: true, gcalState: true, gcalError: true, designer: { select: { name: true } } },
      take: 10,
    }),
    prisma.calendarConnection.findMany({
      where: { active: false, lastError: { not: null } },
      select: { user: { select: { name: true } }, lastError: true },
      take: 5,
    }),
  ]);
  if (stuck.length === 0 && deadConns.length === 0) return { status: "ok" };
  const parts: string[] = [];
  if (stuck.length > 0) {
    parts.push(
      `${stuck.length} משימות סטודיו לא ביומן: ` +
        stuck.map((t) => `"${t.title}" (${t.designer?.name ?? "?"}${t.gcalError ? ` — ${t.gcalError}` : ""})`).join("; ")
    );
  }
  for (const c of deadConns) {
    parts.push(`חיבור היומן של ${c.user?.name ?? "?"} נותק (${c.lastError}) — נדרש חיבור מחדש`);
  }
  return { status: stuck.length > 0 || deadConns.length > 0 ? "warn" : "ok", detail: parts.join(" · ").slice(0, 500) };
}

async function checkIntakeLog(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  const twelveHoursAgo = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const [errors, rejected] = await Promise.all([
    prisma.intakeLog.count({ where: { status: "error", createdAt: { gte: twelveHoursAgo } } }),
    prisma.intakeLog.count({ where: { status: "rejected", createdAt: { gte: twelveHoursAgo } } }),
  ]);
  if (errors > 0) return { status: "fail", detail: `${errors} שגיאות קליטה ב-12 השעות האחרונות (יומן הקליטה)` };
  if (rejected > 10) return { status: "warn", detail: `${rejected} קליטות נדחו ב-12 השעות האחרונות` };
  return { status: "ok" };
}

async function checkMetaPages(): Promise<HealthResult[]> {
  const pages = await prisma.metaPage.findMany({
    where: { active: true },
    select: { pageId: true, pageName: true, pageToken: true, lastError: true },
  });
  const out: HealthResult[] = [];
  for (const p of pages) {
    out.push(
      await run(`meta-page:${p.pageId}`, `פייסבוק — ${p.pageName}`, async () => {
        const res = await withTimeout(
          fetch(`${GRAPH}/${p.pageId}?fields=id&access_token=${encodeURIComponent(p.pageToken)}`, { cache: "no-store" }),
          10000,
          "Graph API"
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return {
            status: "fail" as HealthStatus,
            detail: `טוקן העמוד לא תקין: ${String(data?.error?.message ?? res.status).slice(0, 120)} — יש לחבר את העמוד מחדש`,
          };
        }
        // תוקף הטוקן — התראה 10 ימים מראש (0 = ללא תפוגה).
        if (process.env.META_APP_ID && process.env.META_APP_SECRET) {
          const dbg = await fetch(
            `${GRAPH}/debug_token?input_token=${encodeURIComponent(p.pageToken)}&access_token=${encodeURIComponent(`${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`)}`,
            { cache: "no-store" }
          ).then((r) => r.json()).catch(() => null);
          const exp = dbg?.data?.expires_at;
          if (exp && exp > 0) {
            const daysLeft = Math.floor((exp * 1000 - Date.now()) / 86400000);
            if (daysLeft <= 10) {
              return {
                status: "warn" as HealthStatus,
                detail: `טוקן העמוד יפוג בעוד ${daysLeft} ימים — יש לחבר את העמוד מחדש`,
              };
            }
          }
        }
        if (p.lastError) return { status: "warn" as HealthStatus, detail: `שגיאה אחרונה: ${p.lastError.slice(0, 120)}` };
        return { status: "ok" as HealthStatus };
      })
    );
  }
  return out;
}

// קליטה מקצה-לקצה: ליד סינתטי נכנס דרך ה-webhook האמיתי, נבדק — ונמחק.
async function checkIntakeE2e(): Promise<Omit<HealthResult, "key" | "label" | "ms">> {
  const client = await prisma.client.upsert({
    where: { name: SYNTH_CLIENT_NAME },
    update: {},
    create: { name: SYNTH_CLIENT_NAME, type: "general", active: false },
  });
  let source = await prisma.leadSource.findFirst({
    where: { clientId: client.id, kind: "form", active: true },
  });
  if (!source) {
    source = await prisma.leadSource.create({
      data: {
        clientId: client.id,
        name: "בדיקת קליטה אוטומטית",
        token: `src_${crypto.randomBytes(18).toString("hex")}`,
        kind: "form",
        channel: "other",
      },
    });
  }
  const externalId = `health_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
  const res = await withTimeout(
    fetch(`${BASE}/api/intake/${source.token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: "בדיקת מערכת אוטומטית",
        phone: "0500000000",
        id: externalId,
      }),
    }),
    15000,
    "צינור הקליטה"
  );
  if (!res.ok) return { status: "fail", detail: `ה-webhook החזיר ${res.status} — לידים לא נקלטים!` };
  const lead = await prisma.lead.findFirst({ where: { clientId: client.id, externalId } });
  if (!lead) return { status: "fail", detail: "ה-webhook ענה תקין אבל הליד לא נוצר ב-DB" };
  // ניקוי — הליד הסינתטי נמחק מיד (cascade מוחק הערות/פעילות).
  await prisma.lead.delete({ where: { id: lead.id } }).catch(() => {});
  return { status: "ok" };
}

function checkEnv(): HealthResult {
  const missing: string[] = [];
  if (!process.env.CRON_SECRET) missing.push("CRON_SECRET");
  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET) missing.push("META_APP_ID/SECRET");
  if (!process.env.SUMIT_COMPANY_ID || !process.env.SUMIT_API_KEY) missing.push("SUMIT");
  if (missing.length) {
    return { key: "env", label: "משתני סביבה", status: "fail", detail: `חסרים: ${missing.join(", ")}` };
  }
  return { key: "env", label: "משתני סביבה", status: "ok" };
}

// --- ריצה מלאה ---------------------------------------------------------------

export async function runHealthCheck(): Promise<{
  runId: string;
  results: HealthResult[];
  ok: number;
  warn: number;
  fail: number;
}> {
  const started = new Date();
  const results: HealthResult[] = [];

  // הבדיקות המהירות במקביל; הכבדות (E2E, פייסבוק) אחריהן — הכל בתקציב 60 שניות.
  const [db, site, greenapi, email, sms, openai, r2, transcription, intake] = await Promise.all([
    run("db", "מסד הנתונים (Neon)", checkDb),
    run("site", "האתר וה-API", checkSite),
    run("greenapi", "וואטסאפ (Green API)", checkGreenApi),
    run("email", "מייל (SMTP)", checkEmail),
    run("sms", "SMS (MultiSend)", checkSms),
    run("openai", "OpenAI (תמלול וסוכן)", checkOpenAi),
    run("r2", "אחסון הקלטות (R2)", checkR2),
    run("transcription", "תור התמלול", checkTranscription),
    run("intake-log", "יומן הקליטה", checkIntakeLog),
  ]);
  results.push(db, site, greenapi, email, sms, openai, r2, transcription, intake);
  results.push(await run("studio-gcal", "סנכרון יומן סטודיו", checkStudioGcal));
  results.push(await run("greenapi-sub", "מנוי וואטסאפ (Green API)", checkGreenApiSub));
  results.push(checkEnv());
  results.push(...(await checkCrons()));
  results.push(...(await checkMetaPages()));
  results.push(...(await checkMetaReconciliation()));
  results.push(...(await checkUnroutedForms()));
  results.push(await run("intake-e2e", "קליטת לידים מקצה-לקצה", checkIntakeE2e));

  const ok = results.filter((r) => r.status === "ok").length;
  const warn = results.filter((r) => r.status === "warn").length;
  const fail = results.filter((r) => r.status === "fail").length;

  const runRow = await prisma.healthRun.create({
    data: {
      startedAt: started,
      finishedAt: new Date(),
      ok,
      warn,
      fail,
      results: JSON.stringify(results),
    },
  });

  await reconcileIssues(results);
  return { runId: runRow.id, results, ok, warn, fail };
}

// --- ניהול תקלות והתראות ------------------------------------------------------

const DAILY_REMINDER_MS = 20 * 60 * 60 * 1000; // תזכורת על תקלה פתוחה — פעם ביום

async function reconcileIssues(results: HealthResult[]): Promise<void> {
  const now = new Date();
  const problems = results.filter((r) => r.status !== "ok");
  const toAlert: HealthResult[] = [];

  for (const p of problems) {
    const existing = await prisma.healthIssue.findUnique({ where: { key: p.key } });
    const isNew = !existing || existing.resolvedAt !== null;
    const needReminder =
      existing && !existing.resolvedAt &&
      (!existing.notifiedAt || now.getTime() - existing.notifiedAt.getTime() > DAILY_REMINDER_MS);
    const notify = isNew || needReminder;
    await prisma.healthIssue.upsert({
      where: { key: p.key },
      update: {
        label: p.label,
        detail: p.detail ?? null,
        severity: p.status,
        lastSeenAt: now,
        ...(isNew ? { openedAt: now, resolvedAt: null } : {}),
        ...(notify ? { notifiedAt: now } : {}),
      },
      create: {
        key: p.key,
        label: p.label,
        detail: p.detail ?? null,
        severity: p.status,
        notifiedAt: now,
      },
    });
    if (notify) toAlert.push(p);
  }

  // תקלות פתוחות שנעלמו — נפתרו. תקלות "ext:" מנוהלות ע"י הקרונים שפתחו
  // אותן (בקרת ההתאמה, השומר-לשומר) — ריצת הבריאות לא סוגרת אותן.
  const problemKeys = new Set(problems.map((p) => p.key));
  const open = await prisma.healthIssue.findMany({
    where: { resolvedAt: null, NOT: { key: { startsWith: "ext:" } } },
  });
  const resolved: string[] = [];
  for (const o of open) {
    if (!problemKeys.has(o.key)) {
      await prisma.healthIssue.update({ where: { id: o.id }, data: { resolvedAt: now } });
      resolved.push(o.label);
    }
  }

  if (toAlert.length || resolved.length) {
    await sendHealthAlert(toAlert, resolved).catch((err) => console.error("[health:alert]", err));
  }
}

async function sendHealthAlert(problems: HealthResult[], resolved: string[]): Promise<void> {
  const lines: string[] = [];
  if (problems.length) {
    lines.push("🩺 Apollo CRM — בדיקת המערכת מצאה תקלות:");
    for (const p of problems) {
      lines.push(`${p.status === "fail" ? "❌" : "⚠️"} ${p.label}${p.detail ? ` — ${p.detail}` : ""}`);
    }
  }
  if (resolved.length) {
    lines.push(problems.length ? "" : "🩺 Apollo CRM:", `✅ נפתרו: ${resolved.join(" · ")}`);
  }
  if (problems.length) {
    lines.push(
      "",
      "לטיפול אוטומטי — העתק לקלוד:",
      `"תבדוק ותתקן במערכת: ${problems.map((p) => p.label).join("; ")}"`,
      "",
      `פירוט מלא: ${BASE}/admin/health`
    );
  }
  const body = lines.join("\n");
  const subject = problems.length
    ? `🩺 Apollo CRM — ${problems.length} תקלות בבדיקת המערכת`
    : "🩺 Apollo CRM — התקלות נפתרו";
  await sendMessage({ channel: "whatsapp", to: ALERT_PHONE, body, kind: "system" });
  await sendMessage({ channel: "email", to: ALERT_EMAIL, subject, body, kind: "system" });
}

// --- בדיקת התאמה עמוקה: מטא מול ה-CRM (24 שעות) ------------------------------
// סריקה עצמאית עם שובר-קאש (&_ts=) — מזהה גם רגרסיה של קאש שהמשיכה עצמה
// עיוורת לה, כי היא קוראת דרך אותו צינור. עד 100 לידים אחרונים לכל טופס.
async function checkMetaReconciliation(): Promise<HealthResult[]> {
  const { findMissingLeadIds, parseRouting } = await import("./integrations/metaLeads");
  const pages = await prisma.metaPage.findMany({
    where: { active: true },
    select: { id: true, clientId: true, pageId: true, pageName: true, pageToken: true, routing: true, routedOnly: true },
  });
  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const out: HealthResult[] = [];
  for (const p of pages) {
    out.push(
      await run(`meta-recon:${p.pageId}`, `התאמת לידים מול מטא — ${p.pageName}`, async () => {
        const bust = `&_ts=${Date.now()}`;
        const formsRes = await fetch(
          `${GRAPH}/${p.pageId}/leadgen_forms?fields=id&limit=50&access_token=${encodeURIComponent(p.pageToken)}${bust}`,
          { cache: "no-store" }
        );
        const formsData = await formsRes.json();
        if (!formsRes.ok) {
          if (isMetaRateLimit(formsData?.error ?? formsData)) {
            return { status: "ok" as HealthStatus, detail: "דילוג זמני — מגבלת קצב של מטא (#80005); הלידים נכנסים דרך הוובהוק" };
          }
          return { status: "warn" as HealthStatus, detail: "שליפת הטפסים ממטא נכשלה — לא ניתן להשוות" };
        }
        // רק טפסים שאכן נקלטים: במצב routedOnly טופס ללא כלל ניתוב מדולג
        // בכוונה (resolveTokenForForm מחזיר null) — אין להחשיב את הלידים שלו
        // כ"חסרים ב-CRM", אחרת כל לקוח "רק מנותבים" מקבל התראת שווא.
        const routedForms = new Set(parseRouting(p.routing).map((r) => r.formId));
        const ids: string[] = [];
        for (const form of formsData.data ?? []) {
          if (p.routedOnly && !routedForms.has(String(form.id))) continue;
          const res = await fetch(
            `${GRAPH}/${form.id}/leads?fields=id,created_time,field_data&limit=100&access_token=${encodeURIComponent(p.pageToken)}${bust}`,
            { cache: "no-store" }
          );
          const data = await res.json();
          if (!res.ok) continue;
          for (const lead of data.data ?? []) {
            if (!lead.created_time || new Date(lead.created_time).getTime() < dayAgo) continue;
            const hasIdentity = (lead.field_data ?? []).some((f: any) =>
              ["full_name", "phone", "phone_number", "email", "שם", "שם מלא", "טלפון"].includes(
                String(f.name ?? "").toLowerCase()
              ) && String(Array.isArray(f.values) ? f.values[0] : f.values ?? "").length > 0
            );
            if (hasIdentity) ids.push(String(lead.id));
          }
        }
        const missing = await findMissingLeadIds(p.clientId, ids);
        if (missing.length > 0) {
          return {
            status: "fail" as HealthStatus,
            detail: `${missing.length} מתוך ${ids.length} לידים מ-24 השעות האחרונות קיימים אצל מטא אך חסרים ב-CRM!`,
          };
        }
        return { status: "ok" as HealthStatus, detail: `${ids.length} לידים ב-24 שעות — כולם ב-CRM` };
      })
    );
  }
  return out;
}

// --- טפסים חדשים ללא ניתוב + לידים לא משויכים --------------------------------
// טופס פייסבוק חדש נסרק אוטומטית (החיבור ברמת העמוד), אבל בלי כלל ניתוב
// הלידים שלו נשמרים אצל הלקוח "ללא פרויקט" — בלי משווק. כאן מוודאים שזה
// לא קורה בשקט: התראה גם על הטופס וגם על לידים שכבר ממתינים לשיוך.
async function checkUnroutedForms(): Promise<HealthResult[]> {
  const { listPageForms, parseRouting } = await import("./integrations/metaLeads");
  const pages = await prisma.metaPage.findMany({
    where: { active: true },
    select: { id: true, clientId: true, pageId: true, pageName: true, projectId: true, routing: true, routedOnly: true },
  });
  const out: HealthResult[] = [];
  for (const p of pages) {
    out.push(
      await run(`meta-forms:${p.pageId}`, `כיסוי טפסים — ${p.pageName}`, async () => {
        let forms;
        try {
          forms = await listPageForms(p.id);
        } catch (err) {
          if (isMetaRateLimit((err as Error)?.message)) {
            return { status: "ok" as HealthStatus, detail: "דילוג זמני — מגבלת קצב של מטא (#80005)" };
          }
          throw err;
        }
        const routed = new Set(parseRouting(p.routing).map((r) => r.formId));
        const active = forms.filter((f) => f.status === "ACTIVE");
        const unrouted = active.filter((f) => !routed.has(f.id));
        // מצב "רק טפסים מנותבים": טפסים ללא כלל מדולגים בכוונה — לא תקלת כיסוי.
        if (p.routedOnly) {
          return {
            status: "ok" as HealthStatus,
            detail: `${active.length} טפסים פעילים · ${routed.size} מנותבים (מצב "רק טפסים מנותבים" — השאר מדולגים בכוונה)`,
          };
        }
        // יש ברירת מחדל (פרויקט) → טופס לא-מנותב עדיין מגיע לפרויקט; תקין.
        if (p.projectId || unrouted.length === 0) {
          return {
            status: "ok" as HealthStatus,
            detail: `${active.length} טפסים פעילים — כולם מכוסים`,
          };
        }
        return {
          status: "warn" as HealthStatus,
          detail: `${unrouted.length} טפסים פעילים ללא ניתוב (הלידים ייכנסו ללא פרויקט): ${unrouted
            .map((f) => f.name)
            .slice(0, 3)
            .join(" · ")}`,
        };
      })
    );
  }
  // לידים מפייסבוק שכבר ממתינים לשיוך (שבוע אחרון) — שלא יישכחו בלי משווק.
  out.push(
    await run("unassigned-fb-leads", "לידים ללא פרויקט (פייסבוק)", async () => {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const count = await prisma.lead.count({
        where: { projectId: null, channel: "facebook", archived: false, receivedAt: { gte: weekAgo } },
      });
      if (count > 0) {
        return {
          status: "warn" as HealthStatus,
          detail: `${count} לידים מפייסבוק ללא פרויקט (טופס חדש שטרם נותב?) — יש לשייך בניתוב הטפסים`,
        };
      }
      return { status: "ok" as HealthStatus };
    })
  );
  return out;
}

// --- תקלות חיצוניות (מדווחות מקרונים, לא מריצת הבדיקה) -----------------------
// key חייב להתחיל ב-"ext:" — כדי שריצת הבריאות לא תסגור אותן אוטומטית.

export async function reportExternalIssue(
  key: string,
  label: string,
  detail: string,
  severity: "fail" | "warn" = "fail"
): Promise<void> {
  const now = new Date();
  const existing = await prisma.healthIssue.findUnique({ where: { key } });
  const isNew = !existing || existing.resolvedAt !== null;
  const needReminder =
    existing && !existing.resolvedAt &&
    (!existing.notifiedAt || now.getTime() - existing.notifiedAt.getTime() > DAILY_REMINDER_MS);
  await prisma.healthIssue.upsert({
    where: { key },
    update: {
      label,
      detail,
      severity,
      lastSeenAt: now,
      ...(isNew ? { openedAt: now, resolvedAt: null } : {}),
      ...(isNew || needReminder ? { notifiedAt: now } : {}),
    },
    create: { key, label, detail, severity, notifiedAt: now },
  });
  if (isNew || needReminder) {
    await sendHealthAlert([{ key, label, status: severity, detail }], []).catch((err) =>
      console.error("[health:ext-alert]", err)
    );
  }
}

export async function resolveExternalIssue(key: string): Promise<void> {
  const open = await prisma.healthIssue.findFirst({ where: { key, resolvedAt: null } });
  if (!open) return;
  await prisma.healthIssue.update({ where: { id: open.id }, data: { resolvedAt: new Date() } });
  await sendHealthAlert([], [open.label]).catch(() => {});
}

// --- שומר לשומר: קרון התזכורות מוודא שקרון הבריאות עצמו רץ -------------------
export async function watchdogHealthCron(): Promise<void> {
  try {
    const beat = await prisma.cronHeartbeat.findUnique({ where: { id: "health" } });
    if (!beat) return; // טרם רץ אף פעם — ייתפס אחרי הריצה הראשונה
    const ageH = (Date.now() - beat.lastRunAt.getTime()) / 3600_000;
    if (ageH > 26) {
      await reportExternalIssue(
        "ext:health-cron",
        "קרון בדיקת הבריאות לא רץ",
        `הבדיקה האוטומטית לא רצה כבר ${Math.round(ageH)} שעות — המערכת ללא ניטור!`,
        "fail"
      );
    } else {
      await resolveExternalIssue("ext:health-cron");
    }
  } catch (err) {
    console.error("[health:watchdog]", err);
  }
}
