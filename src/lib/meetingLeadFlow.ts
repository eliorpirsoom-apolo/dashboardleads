import { prisma } from "./prisma";
import { getTaskAgentConfig } from "./taskAgent";
import { sendMessage } from "./messaging";
import { formatDateTime } from "./format";
import { ilDateAtHour } from "./time";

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
      lead: { select: { fullName: true, phone: true, projectId: true } },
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
  const confirmBody =
    `שלום${task.lead.fullName ? ` ${task.lead.fullName}` : ""} 👋\n\n` +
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
