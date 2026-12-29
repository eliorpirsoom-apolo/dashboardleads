import { prisma } from "./prisma";
import { sendMessage } from "./messaging";
import { formatTime } from "./format";
import { ilDayStart, ilDayEnd } from "./time";

// ---------------------------------------------------------------------------
// ☀️ תקציר בוקר למשווקים (צד לקוח): "היום — X חזרות, Y פגישות, Z לידים
// חדשים ממתינים". נשלח בוואטסאפ פעם ביום בחלון 08:30-09:30 (שעון ישראל),
// רק למשווקים שיש להם משהו על השולחן. דדופ לפי הודעה שנשלחה היום.
// ---------------------------------------------------------------------------

const DIGEST_MARK = "תקציר בוקר למשווק";

function ilMinutesNow(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return h * 60 + m;
}

export async function sendAgentMorningDigests(force = false): Promise<number> {
  const nowMin = ilMinutesNow();
  if (!force && (nowMin < 8 * 60 + 30 || nowMin > 9 * 60 + 30)) return 0;

  const now = new Date();
  const dayStart = ilDayStart(now);
  const dayEnd = ilDayEnd(now);

  // משווקים פעילים עם מספר טלפון (צד לקוח).
  const agents = await prisma.user.findMany({
    where: { role: "CLIENT", isAgent: true, active: true, phone: { not: null } },
    select: { id: true, name: true, phone: true, clientId: true },
  });
  let sent = 0;

  for (const agent of agents) {
    if (!agent.phone || !agent.clientId) continue;
    // דדופ יומי — הודעת תקציר אחת ביום.
    const already = await prisma.message.findFirst({
      where: {
        to: agent.phone,
        kind: "reminder",
        subject: DIGEST_MARK,
        createdAt: { gte: dayStart },
      },
      select: { id: true },
    });
    if (already) continue;

    const [newLeads, dueToday, overdue, meetings, callbacks] = await Promise.all([
      prisma.lead.count({
        where: { clientId: agent.clientId, archived: false, assigneeId: agent.id, firstHandledAt: null },
      }),
      prisma.task.count({
        where: {
          assigneeId: agent.id,
          status: { in: ["open", "in_progress"] },
          type: { not: "meeting" },
          dueAt: { gte: dayStart, lt: dayEnd },
        },
      }),
      prisma.task.count({
        where: {
          assigneeId: agent.id,
          status: { in: ["open", "in_progress"] },
          dueAt: { lt: dayStart },
        },
      }),
      prisma.task.findMany({
        where: {
          assigneeId: agent.id,
          status: { in: ["open", "in_progress"] },
          type: "meeting",
          dueAt: { gte: dayStart, lt: dayEnd },
        },
        orderBy: { dueAt: "asc" },
        select: { title: true, dueAt: true, lead: { select: { fullName: true, phone: true } } },
        take: 10,
      }),
      // לידים בסטטוס "לחזור בהמשך" המשויכים למשווק — שם+טלפון (כמו בדוח המפורט).
      prisma.lead.findMany({
        where: { clientId: agent.clientId, assigneeId: agent.id, archived: false, status: { name: { contains: "לחזור" } } },
        orderBy: { receivedAt: "desc" },
        take: 50,
        select: { fullName: true, phone: true },
      }),
    ]);

    if (newLeads + dueToday + overdue + meetings.length + callbacks.length === 0) continue; // אין מה לדווח

    const lines = [
      `☀️ בוקר טוב ${agent.name.split(" ")[0]}! הנה היום שלך:`,
      newLeads > 0 ? `🆕 ${newLeads} לידים חדשים ממתינים למענה ראשון` : null,
      dueToday > 0 ? `📞 ${dueToday} חזרות ללידים להיום` : null,
      overdue > 0 ? `🔴 ${overdue} משימות באיחור — כדאי לסגור קודם` : null,
      meetings.length > 0
        ? `📅 פגישות היום (${meetings.length}):\n${meetings
            .map(
              (m) =>
                `   • ${formatTime(m.dueAt)} — ${m.lead?.fullName?.trim() || m.title}` +
                (m.lead?.phone?.trim() ? ` · ${m.lead.phone.trim()}` : "")
            )
            .join("\n")}`
        : null,
      callbacks.length > 0
        ? `🔁 לחזור בהמשך (${callbacks.length}):\n${callbacks
            .map((l) => `   • ${l.fullName?.trim() || "ללא שם"} — ${l.phone?.trim() || "ללא טלפון"}`)
            .join("\n")}`
        : null,
      `\nהכל מחכה לך בלוח: app.apolloadv.co.il/app`,
    ].filter(Boolean);

    const res = await sendMessage({
      channel: "whatsapp",
      to: agent.phone,
      subject: DIGEST_MARK,
      body: lines.join("\n"),
      kind: "reminder",
      clientId: agent.clientId,
    });
    if (res.status === "sent") sent++;
  }
  return sent;
}

const FIELD_DIGEST_MARK = "פגישות היום — איש שטח";

// ---------------------------------------------------------------------------
// 🗓️ תקציר פגישות היום לאיש שטח חיצוני (מספר שהוגדר בהגדרות הוואטסאפ של
// הפרויקט — meetingDigestPhone). לא חייב להיות משתמש במערכת. נשלח בוואטסאפ
// פעם ביום בחלון 08:30-09:30, רק אם יש פגישות היום בפרויקט. שמות+טלפונים.
// ---------------------------------------------------------------------------
export async function sendFieldAgentMeetingDigests(force = false): Promise<number> {
  const nowMin = ilMinutesNow();
  if (!force && (nowMin < 8 * 60 + 30 || nowMin > 9 * 60 + 30)) return 0;

  const now = new Date();
  const dayStart = ilDayStart(now);
  const dayEnd = ilDayEnd(now);

  const rows = await prisma.projectWhatsapp.findMany({
    where: { meetingDigestPhone: { not: null } },
    select: { meetingDigestPhone: true, project: { select: { id: true, name: true, clientId: true } } },
  });
  let sent = 0;

  for (const row of rows) {
    const phone = row.meetingDigestPhone?.trim();
    if (!phone || !row.project) continue;
    // דדופ יומי לפי מספר.
    const already = await prisma.message.findFirst({
      where: { to: phone, kind: "reminder", subject: FIELD_DIGEST_MARK, createdAt: { gte: dayStart } },
      select: { id: true },
    });
    if (already) continue;

    const meetings = await prisma.task.findMany({
      where: {
        type: "meeting",
        status: { in: ["open", "in_progress"] },
        dueAt: { gte: dayStart, lt: dayEnd },
        lead: { projectId: row.project.id },
      },
      orderBy: { dueAt: "asc" },
      select: { title: true, dueAt: true, location: true, lead: { select: { fullName: true, phone: true } } },
    });
    if (meetings.length === 0) continue; // אין פגישות היום — לא שולחים

    const body = [
      `בוקר טוב! ☀️ פגישות היום בפרויקט ${row.project.name} (${meetings.length}):`,
      ...meetings.map(
        (m) =>
          `🕐 ${formatTime(m.dueAt)} — ${m.lead?.fullName?.trim() || m.title}` +
          (m.lead?.phone?.trim() ? ` · ${m.lead.phone.trim()}` : "") +
          (m.location?.trim() ? ` · 📍 ${m.location.trim()}` : "")
      ),
    ].join("\n");

    const res = await sendMessage({
      channel: "whatsapp",
      to: phone,
      subject: FIELD_DIGEST_MARK,
      body,
      kind: "reminder",
      clientId: row.project.clientId,
    });
    if (res.status === "sent") sent++;
  }
  return sent;
}
