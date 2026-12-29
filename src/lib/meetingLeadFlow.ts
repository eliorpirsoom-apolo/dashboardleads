import { prisma } from "./prisma";
import { getTaskAgentConfig } from "./taskAgent";
import { sendMessage, renderTemplate } from "./messaging";
import { formatDateTime } from "./format";
import { ilDateAtHour } from "./time";
import { onLeadStatusChanged } from "./hooks";

// ---------------------------------------------------------------------------
// פלואו פגישה עם ליד — נקרא מיצירת פגישה (Task type=meeting המקושרת לליד):
//   1) אישור וואטסאפ מיידי לליד עם כל הפרטים (מהמופע של הלקוח).
//   2) תזכורת אוטומטית לליד יום לפני הפגישה (ברירת מחדל 18:00 שעון ישראל).
//   3) תזכורת אוטומטית לליד ביום הפגישה (ברירת מחדל 09:00 שעון ישראל).
// התזכורות נוצרות כ-Reminder(target="lead") ונשלחות ע"י קרון התזכורות הקיים,
// שכבר שולח לליד מהמופע של הלקוח. מדלגים על זמן שכבר עבר (קביעה ליום הקרוב).
// נשלח רק כשהמתג דלוק ולליד יש טלפון. מגודר ב-try/catch אצל הקורא — אל יפיל
// את יצירת הפגישה.
// ---------------------------------------------------------------------------

export interface MeetingLeadFlowResult {
  confirmSent: boolean;
  remindersScheduled: number;
  skipped?: string;
}

export async function scheduleMeetingLeadFlow(taskId: string): Promise<MeetingLeadFlowResult> {
  const result: MeetingLeadFlowResult = { confirmSent: false, remindersScheduled: 0 };

  const cfg = await getTaskAgentConfig();
  if (!cfg.meetingLeadFlowEnabled) return { ...result, skipped: "disabled" };

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      lead: {
        select: {
          fullName: true,
          phone: true,
          projectId: true,
          project: { select: { name: true } },
        },
      },
      client: { select: { name: true } },
      assignee: { select: { name: true } },
    },
  });
  if (!task || task.type !== "meeting" || !task.leadId) return { ...result, skipped: "not-lead-meeting" };
  if (!task.lead?.phone) return { ...result, skipped: "no-phone" };

  const orgName = task.client?.name ?? "אפולו פרסום";
  const when = formatDateTime(task.dueAt);
  const locLine = task.location ? `\n📍 מיקום: ${task.location}` : "";
  const withLine = task.assignee?.name ? `\nניפגש עם ${task.assignee.name}.` : "";

  // (1) אישור מיידי לליד — מהמופע של הלקוח/פרויקט (viaClientWa).
  // נוסח חופשי מההגדרות אם הוגדר; אחרת ברירת המחדל הקבועה (זהה להתנהגות הקודמת).
  const confirmBody = cfg.meetingConfirmTemplate?.trim()
    ? renderTemplate(cfg.meetingConfirmTemplate, {
        name: task.lead.fullName ?? "",
        datetime: when,
        location: task.location ?? "",
        assignee: task.assignee?.name ?? "",
        client: orgName,
        project: task.lead.project?.name ?? "",
      })
    : `שלום${task.lead.fullName ? ` ${task.lead.fullName}` : ""} 👋\n\n` +
      `הפגישה שלנו נקבעה ל-📅 ${when}.${locLine}${withLine}\n\n` +
      `נשמח לראותך! אם צריך לשנות מועד — פשוט השב/י להודעה זו.\n\n` +
      `בברכה,\n${orgName}`;
  const res = await sendMessage({
    channel: "whatsapp",
    to: task.lead.phone,
    subject: "אישור פגישה",
    body: confirmBody,
    kind: "automation",
    clientId: task.clientId,
    leadId: task.leadId,
    projectId: task.lead.projectId,
    viaClientWa: true,
  }).catch(() => null);
  if (res && (res.status === "sent" || res.status === "skipped")) result.confirmSent = true;

  // (2)+(3) תזכורות לליד: יום לפני + ביום הפגישה. מדלגים על זמן שעבר או שאחרי הפגישה.
  const now = Date.now();
  const dueMs = task.dueAt.getTime();
  const candidates = [
    ilDateAtHour(task.dueAt, -1, cfg.meetingLeadDayBeforeHour), // יום לפני
    ilDateAtHour(task.dueAt, 0, cfg.meetingLeadDayOfHour), // ביום הפגישה
  ];
  const rows = candidates
    .filter((t) => t.getTime() > now && t.getTime() < dueMs)
    .map((remindAt) => ({ taskId: task.id, channel: "whatsapp", target: "lead", remindAt }));
  if (rows.length) {
    await prisma.reminder.createMany({ data: rows });
    result.remindersScheduled = rows.length;
  }

  return result;
}

// ---------------------------------------------------------------------------
// שינוי סטטוס אוטומטי כשנקבעת פגישה: מעביר את הליד לסטטוס "נקבעה פגישה" של
// הלקוח (ברירת מחדל שנזרעת לכל לקוח). בלתי-תלוי במתג פלואו-הפגישה — קורה תמיד
// כשנוצרת פגישה המקושרת לליד. לא מזיז ליד שכבר נסגר (עסקה/לא רלוונטי), ונופל
// בחן אם ללקוח אין סטטוס כזה. מריץ onLeadStatusChanged כדי שאוטומציות-סטטוס
// והיסטוריית המלאי יפעלו כרגיל.
// ---------------------------------------------------------------------------
// מעביר ליד לסטטוס של הלקוח שמתאים ל-match (לפי שם). לא מזיז ליד שכבר נסגר
// (עסקה/לא רלוונטי), נופל בחן אם אין סטטוס מתאים, ומריץ onLeadStatusChanged.
async function moveLeadToStatusByName(
  leadId: string,
  match: (name: string) => boolean,
  actorName: string
): Promise<boolean> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, clientId: true, statusId: true },
  });
  if (!lead) return false;

  if (lead.statusId) {
    const cur = await prisma.leadStatus.findUnique({
      where: { id: lead.statusId },
      select: { systemKind: true },
    });
    if (cur && (cur.systemKind === "won" || cur.systemKind === "lost")) return false;
  }

  const statuses = await prisma.leadStatus.findMany({
    where: { clientId: lead.clientId },
    select: { id: true, name: true },
  });
  const target = statuses.find((s) => match(s.name));
  if (!target || target.id === lead.statusId) return false;

  const prev = lead.statusId;
  await prisma.lead.update({ where: { id: lead.id }, data: { statusId: target.id } });
  await onLeadStatusChanged(lead.id, prev, target.id, actorName).catch(() => {});
  return true;
}

// בקביעת פגישה → "נקבעה פגישה".
export async function moveLeadToMeetingStatus(leadId: string): Promise<boolean> {
  return moveLeadToStatusByName(
    leadId,
    (n) => n === "נקבעה פגישה" || n.includes("פגישה"),
    "מערכת — נקבעה פגישה"
  );
}

// בביטול פגישה → "לחזור בהמשך".
export async function moveLeadAfterMeetingCancel(leadId: string): Promise<boolean> {
  return moveLeadToStatusByName(
    leadId,
    (n) => n === "לחזור בהמשך" || n.includes("לחזור"),
    "מערכת — פגישה בוטלה"
  );
}

// ---------------------------------------------------------------------------
// הודעת ביטול פגישה לליד: נשלחת מהמופע של הלקוח/פרויקט (viaClientWa) כשפגישה
// המקושרת לליד מבוטלת/נמחקת. מבקשת מהליד לחזור אלינו לתיאום מועד חדש.
// best-effort — מגודר אצל הקורא; לא יפיל את ביטול הפגישה.
// ---------------------------------------------------------------------------
export async function notifyLeadMeetingCanceled(taskId: string): Promise<boolean> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    include: {
      lead: {
        select: {
          fullName: true,
          phone: true,
          projectId: true,
          project: { select: { name: true } },
        },
      },
      client: { select: { name: true } },
    },
  });
  if (!task || task.type !== "meeting" || !task.leadId || !task.lead?.phone) return false;

  const cfg = await getTaskAgentConfig();
  const orgName = task.client?.name ?? "אפולו פרסום";
  const body = cfg.meetingCancelTemplate?.trim()
    ? renderTemplate(cfg.meetingCancelTemplate, {
        name: task.lead.fullName ?? "",
        datetime: formatDateTime(task.dueAt),
        location: task.location ?? "",
        client: orgName,
        project: task.lead.project?.name ?? "",
      })
    : `שלום${task.lead.fullName ? ` ${task.lead.fullName}` : ""} 👋\n\n` +
      `הפגישה שנקבעה בוטלה.\n` +
      `לקביעת מועד חדש נשמח שתחזור/י אלינו — אפשר להשיב להודעה זו או לחייג למספר זה.\n\n` +
      `בברכה,\n${orgName}`;
  const res = await sendMessage({
    channel: "whatsapp",
    to: task.lead.phone,
    subject: "ביטול פגישה",
    body,
    kind: "automation",
    clientId: task.clientId,
    leadId: task.leadId,
    projectId: task.lead.projectId,
    viaClientWa: true,
  }).catch(() => null);
  return !!(res && (res.status === "sent" || res.status === "skipped"));
}
