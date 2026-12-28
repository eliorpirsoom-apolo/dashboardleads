import { prisma } from "./prisma";
import { getTaskAgentConfig } from "./taskAgent";
import { sendMessage } from "./messaging";
import { formatDateTime } from "./format";

// ---------------------------------------------------------------------------
// פולו-אפ אחרי פגישה — רוכב על קרון ה-5 דקות. פגישה (Task type="meeting")
// המקושרת לליד שמועדה חלף לפני X דקות → נדנוד לסוכן המשויך לעדכן תוצאה
// (סיכום / צעד הבא / סטטוס). נשלח פעם אחת לכל פגישה (Task.meetingFollowupAt),
// ורק בשעות הפעילות (שעון ישראל) כדי לא לנדנד באמצע הלילה.
// ---------------------------------------------------------------------------

const BATCH = 30; // תקרת פגישות להרצה אחת
const LOOKBACK_HOURS = 24; // מנדנדים רק על פגישות מהיממה האחרונה (לא על ישנות)
const WORK_START = 8; // שעת פעילות ראשונה (שעון ישראל)
const WORK_END = 21; // אחרי שעה זו — ממתינים לבוקר

function ilHourNow(): number {
  const t = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jerusalem",
    hour: "2-digit",
    hour12: false,
  }).format(new Date());
  return parseInt(t, 10) || 0;
}

export interface MeetingFollowupResult {
  checked: number;
  sent: number;
}

export async function runMeetingFollowups(): Promise<MeetingFollowupResult> {
  const result: MeetingFollowupResult = { checked: 0, sent: 0 };
  const cfg = await getTaskAgentConfig();
  if (!cfg.meetingFollowupEnabled) return result;

  // שעות פעילות — מחוץ להן לא מנדנדים (הפגישה עדיין מסומנת null ותיתפס בבוקר).
  const h = ilHourNow();
  if (h < WORK_START || h >= WORK_END) return result;

  const now = Date.now();
  const delayMs = Math.max(0, cfg.meetingFollowupDelayMin) * 60 * 1000;
  const endedBefore = new Date(now - delayMs);
  const lookback = new Date(now - LOOKBACK_HOURS * 60 * 60 * 1000);

  const meetings = await prisma.task.findMany({
    where: {
      type: "meeting",
      status: "open",
      meetingFollowupAt: null,
      leadId: { not: null },
      dueAt: { lte: endedBefore, gte: lookback },
    },
    orderBy: { dueAt: "asc" },
    take: BATCH,
    include: {
      assignee: { select: { id: true, name: true, whatsappPhone: true, active: true, role: true } },
      lead: { select: { fullName: true, phone: true, number: true } },
    },
  });
  result.checked = meetings.length;
  if (meetings.length === 0) return result;

  for (const t of meetings) {
    const leadName = t.lead?.fullName || t.lead?.phone || "הליד";
    const body =
      `📋 פולו-אפ אחרי פגישה\n\n` +
      `הפגישה עם ${leadName}${t.lead?.number ? ` (#${t.lead.number})` : ""} ` +
      `מ-${formatDateTime(t.dueAt)} הסתיימה.\n` +
      `עדכן תוצאה: סכם את הפגישה, קבע צעד הבא, או עדכן סטטוס בכרטיס הליד.`;

    // נדנוד בוואטסאפ לסוכן המשויך (אם יש מספר פעיל).
    if (t.assignee?.whatsappPhone && t.assignee.active) {
      await sendMessage({
        channel: "whatsapp",
        to: t.assignee.whatsappPhone,
        subject: "פולו-אפ אחרי פגישה",
        body,
        kind: "automation",
        clientId: t.clientId,
        leadId: t.leadId,
      }).catch(() => {});
      result.sent++;
    }

    // התראה בפעמון (in-app) לסוכן המשויך — גם בלי מספר וואטסאפ.
    if (t.assigneeId) {
      const link = t.assignee?.role === "ADMIN" ? "/admin/leads" : "/app/leads";
      await prisma.notification
        .create({
          data: {
            userId: t.assigneeId,
            kind: "meeting_followup",
            text: `פולו-אפ: פגישה עם ${leadName} הסתיימה — עדכן תוצאה.`,
            link,
          },
        })
        .catch(() => {});
    }

    // סימון — שהנדנוד לא יישלח שוב על אותה פגישה.
    await prisma.task
      .update({ where: { id: t.id }, data: { meetingFollowupAt: new Date() } })
      .catch(() => {});
  }

  return result;
}
