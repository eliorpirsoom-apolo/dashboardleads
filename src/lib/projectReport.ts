import { prisma } from "./prisma";
import { sendMessage } from "./messaging";
import { sendWhatsappToChat } from "./whatsapp";
import { IL_TZ, ilDayStart, ilMonthKey, ilDateKey } from "./time";

// ---------------------------------------------------------------------------
// דוח תקופתי לפרויקט (יומי/שבועי) — סיכום קצר בוואטסאפ לנמען נבחר (מספר אישי
// או קבוצה). המדדים נספרים "לפי עדכונים במערכת": לידים חדשים, מעברים לסטטוס
// "פגישה" ולסטטוס זכייה (חוזה), וההוצאה שהוזנה לחודש הנוכחי.
// ---------------------------------------------------------------------------

export type Frequency = "off" | "daily" | "weekly";

export interface ProjectMetrics {
  leads: number;
  meetings: number | null; // null = לא הוגדר סטטוס פגישה
  offers: number | null; // null = לא הוגדר סטטוס הצעת רכישה
  contracts: number;
  spend: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// טווח הדוח: יומי = היום הקלנדרי הקודם (ישראל); שבועי = 7 הימים שקדמו להיום.
// ה-`to` בלעדי (תחילת היום הנוכחי בישראל).
export function reportPeriod(freq: Exclude<Frequency, "off">, now = new Date()): { from: Date; to: Date } {
  const to = ilDayStart(now);
  const from = new Date(to.getTime() - (freq === "weekly" ? 7 : 1) * DAY_MS);
  return { from, to };
}

async function computeMetrics(
  projectId: string,
  clientId: string,
  from: Date,
  to: Date,
  meetingStatusId: string | null,
  offerStatusId: string | null
): Promise<ProjectMetrics> {
  const wonStatuses = await prisma.leadStatus.findMany({
    where: { clientId, systemKind: "won" },
    select: { name: true },
  });
  const wonNames = wonStatuses.map((s) => s.name);
  const [meetingStatus, offerStatus] = await Promise.all([
    meetingStatusId
      ? prisma.leadStatus.findUnique({ where: { id: meetingStatusId }, select: { name: true } })
      : Promise.resolve(null),
    offerStatusId
      ? prisma.leadStatus.findUnique({ where: { id: offerStatusId }, select: { name: true } })
      : Promise.resolve(null),
  ]);

  const [leads, contracts, spendAgg, meetings, offers] = await Promise.all([
    prisma.lead.count({
      where: { projectId, archived: false, receivedAt: { gte: from, lt: to } },
    }),
    wonNames.length
      ? prisma.leadActivity.count({
          where: { kind: "status", toValue: { in: wonNames }, createdAt: { gte: from, lt: to }, lead: { projectId } },
        })
      : Promise.resolve(0),
    prisma.budget.aggregate({
      _sum: { spend: true },
      where: { projectId, period: "monthly", periodKey: ilMonthKey(to) },
    }),
    meetingStatus?.name
      ? prisma.leadActivity.count({
          where: { kind: "status", toValue: meetingStatus.name, createdAt: { gte: from, lt: to }, lead: { projectId } },
        })
      : Promise.resolve(null),
    offerStatus?.name
      ? prisma.leadActivity.count({
          where: { kind: "status", toValue: offerStatus.name, createdAt: { gte: from, lt: to }, lead: { projectId } },
        })
      : Promise.resolve(null),
  ]);

  return { leads, meetings, offers, contracts, spend: spendAgg._sum.spend ?? 0 };
}

function fmtDate(d: Date): string {
  return new Intl.DateTimeFormat("he-IL", { timeZone: IL_TZ, day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

export function buildReportMessage(
  projectName: string,
  freq: Exclude<Frequency, "off">,
  from: Date,
  to: Date,
  m: ProjectMetrics,
  extraSection?: string // דוח מורחב: רשימת לידים, נכנסת לפני הפוטר
): string {
  const lastDay = new Date(to.getTime() - DAY_MS); // היום האחרון שנכלל (to בלעדי)
  const period = freq === "daily" ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(lastDay)}`;
  const title = freq === "daily" ? "דוח יומי" : "דוח שבועי";
  const leadsLabel = freq === "daily" ? "לידים שנכנסו אתמול" : "לידים שנכנסו";
  const spend = `${Math.round(m.spend).toLocaleString("he-IL")} ש״ח`;
  const lines = [
    `📊 ${title} — ${projectName}`,
    period,
    "",
    `📥 ${leadsLabel}: ${m.leads}`,
    `🤝 פגישות שנסגרו: ${m.meetings === null ? "— (הגדירו סטטוס פגישה)" : m.meetings}`,
    `📝 הצעות רכישה: ${m.offers === null ? "— (הגדירו סטטוס הצעה)" : m.offers}`,
    `✍️ חוזים: ${m.contracts}`,
    `💰 תקציב מדיה (מתחילת החודש): ${spend}`,
  ];
  if (extraSection) lines.push("", extraSection);
  lines.push("", "— אפולו פרסום");
  return lines.join("\n");
}

// ---- דוח מורחב: רשימת הלידים של התקופה, מופרדת כתובים / טלפוניים -------------
interface LeadRow {
  fullName: string | null;
  phone: string | null;
  kind: string;
  status: { name: string } | null;
}

const LEAD_LIST_CAP = 100; // תקרה לכל סקשן, כדי שהודעה שבועית לא תצא ענקית

function fmtLeadLine(l: LeadRow): string {
  const name = l.fullName?.trim() || "ללא שם";
  const phone = l.phone?.trim() || "—";
  const status = l.status?.name?.trim();
  return status ? `• ${name} — ${phone} — ${status}` : `• ${name} — ${phone}`;
}

// שליפת הלידים שנכנסו בתקופה (חדש→ישן) עם סטטוס, לבניית הרשימה.
async function fetchPeriodLeads(projectId: string, from: Date, to: Date): Promise<LeadRow[]> {
  return prisma.lead.findMany({
    where: { projectId, archived: false, receivedAt: { gte: from, lt: to } },
    orderBy: { receivedAt: "desc" },
    select: { fullName: true, phone: true, kind: true, status: { select: { name: true } } },
  });
}

// בניית הסקשן המורחב: לידים כתובים (טופס/דף נחיתה) מול לידים טלפוניים.
export function buildLeadListSection(leads: LeadRow[]): string {
  const phone = leads.filter((l) => l.kind === "call");
  const written = leads.filter((l) => l.kind !== "call"); // טופס/דף נחיתה/וואטסאפ/ידני
  const lines: string[] = [];
  const addSection = (title: string, rows: LeadRow[]) => {
    if (lines.length) lines.push("");
    lines.push(`${title} (${rows.length})`);
    if (rows.length === 0) {
      lines.push("— אין —");
      return;
    }
    for (const l of rows.slice(0, LEAD_LIST_CAP)) lines.push(fmtLeadLine(l));
    if (rows.length > LEAD_LIST_CAP) lines.push(`…ועוד ${rows.length - LEAD_LIST_CAP} לידים`);
  };
  addSection("📝 לידים כתובים (טופס / דף נחיתה)", written);
  addSection("📞 לידים טלפוניים", phone);
  return lines.join("\n");
}

async function deliver(recipient: string, body: string, clientId: string): Promise<boolean> {
  if (recipient.trim().endsWith("@g.us")) {
    const r = await sendWhatsappToChat(recipient.trim(), body);
    return r.ok;
  }
  const r = await sendMessage({ channel: "whatsapp", to: recipient, body, kind: "system", clientId });
  return r.status === "sent";
}

// שליחה מיידית לבדיקה (כפתור "שלח עכשיו") — מתעלם מהתזמון/כפילות.
export async function sendProjectReportNow(
  projectId: string
): Promise<{ ok: boolean; sent?: boolean; reason?: string; preview?: string }> {
  const report = await prisma.projectReport.findUnique({
    where: { projectId },
    include: { project: { select: { name: true, clientId: true } } },
  });
  if (!report || !report.project) return { ok: false, reason: "אין הגדרת דוח לפרויקט" };
  if (!report.recipient) return { ok: false, reason: "לא הוגדר נמען" };
  const freq: Exclude<Frequency, "off"> = report.frequency === "weekly" ? "weekly" : "daily";
  const { from, to } = reportPeriod(freq);
  const m = await computeMetrics(projectId, report.project.clientId, from, to, report.meetingStatusId, report.offerStatusId);
  const extra = report.includeLeadList
    ? buildLeadListSection(await fetchPeriodLeads(projectId, from, to))
    : undefined;
  const body = buildReportMessage(report.project.name, freq, from, to, m, extra);
  const sent = await deliver(report.recipient, body, report.project.clientId);
  return { ok: true, sent, preview: body };
}

// ריצת הקרון (כל 5 דק׳ מתוך /api/cron/reminders): שולח את הדוחות שהגיע זמנם.
export async function runProjectReports(now = new Date()): Promise<{ sent: number }> {
  const ilHour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: IL_TZ, hour: "2-digit", hourCycle: "h23" }).format(now)
  );
  const todayKey = ilDateKey(now);
  const ilWeekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay(); // 0=ראשון

  const reports = await prisma.projectReport.findMany({
    where: { frequency: { in: ["daily", "weekly"] }, NOT: { recipient: null } },
    include: { project: { select: { name: true, clientId: true, status: true } } },
  });

  let sent = 0;
  for (const r of reports) {
    if (!r.project || r.project.status !== "active" || !r.recipient) continue;
    if (r.lastSentOn === todayKey) continue; // כבר נשלח היום
    if (ilHour !== r.sendHour) continue; // לא השעה שנבחרה
    if (r.frequency === "weekly" && ilWeekday !== r.weekday) continue; // לא היום בשבוע
    try {
      const freq: Exclude<Frequency, "off"> = r.frequency === "weekly" ? "weekly" : "daily";
      const { from, to } = reportPeriod(freq, now);
      const m = await computeMetrics(r.projectId, r.project.clientId, from, to, r.meetingStatusId, r.offerStatusId);
      const extra = r.includeLeadList
        ? buildLeadListSection(await fetchPeriodLeads(r.projectId, from, to))
        : undefined;
      const body = buildReportMessage(r.project.name, freq, from, to, m, extra);
      const ok = await deliver(r.recipient, body, r.project.clientId);
      // מסמנים כנשלח היום בכל מקרה — כדי לא לנסות שוב כל 5 דק׳ באותה שעה.
      await prisma.projectReport.update({ where: { id: r.id }, data: { lastSentOn: todayKey } });
      if (ok) sent++;
    } catch (e) {
      console.error("[project-report]", r.projectId, e);
    }
  }
  return { sent };
}
