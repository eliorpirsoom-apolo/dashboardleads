import { prisma } from "./prisma";
import { renderTemplate } from "./messaging";
import { sendWhatsappRaw, clientWaCreds, projectWaCreds } from "./whatsapp";

// נוסח ברירת-מחדל למענה אוטומטי לליד שלא נענה (ניתן לעריכה פר-פרויקט).
export const DEFAULT_NO_ANSWER_TEXT =
  "שלום {{name}}, ניסינו להשיג אותך ולא הצלחנו 🙂 נשמח לחזור אליך בנוגע ל{{project}}. אפשר להשיב כאן או להתקשר אלינו.";

// ---------------------------------------------------------------------------
// מענה אוטומטי לליד שלא נענה. כשמשווק מסמן "☎️ חייגתי — אין מענה" על ליד,
// נשלחת הודעת וואטסאפ אחת *לליד עצמו* (ל-lead.phone) — מהמופע הייעודי של
// הפרויקט (או של הלקוח כנפילה), כדי שהליד יראה את מספר הפרויקט/המפתח.
// פעם אחת לליד (noAnswerReplyAt חוסם כפילות). מופעל רק אם המתג דלוק בפרויקט.
// ---------------------------------------------------------------------------
export async function maybeAutoReplyUnanswered(
  leadId: string
): Promise<{ sent: boolean; reason?: string }> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true,
      fullName: true,
      phone: true,
      clientId: true,
      projectId: true,
      noAnswerReplyAt: true,
      project: {
        select: {
          name: true,
          whatsapp: { select: { noAnswerEnabled: true, noAnswerText: true } },
        },
      },
    },
  });
  if (!lead) return { sent: false, reason: "no-lead" };
  if (lead.noAnswerReplyAt) return { sent: false, reason: "already-sent" };
  if (!lead.projectId || !lead.project) return { sent: false, reason: "no-project" };

  const cfg = lead.project.whatsapp;
  if (!cfg?.noAnswerEnabled) return { sent: false, reason: "disabled" };
  if (!lead.phone?.trim()) return { sent: false, reason: "no-phone" };

  // השולח: המופע של הפרויקט, ואם אין — המופע של הלקוח. בלי נפילה למספר הסוכנות
  // (מדיניות: הודעות ללידים יוצאות רק מהמספר של הפרויקט/הלקוח).
  const creds = (await projectWaCreds(lead.projectId)) ?? (await clientWaCreds(lead.clientId));
  if (!creds) return { sent: false, reason: "no-instance" };

  const template = cfg.noAnswerText?.trim() || DEFAULT_NO_ANSWER_TEXT;
  const body = renderTemplate(template, {
    name: lead.fullName?.trim() || "",
    project: lead.project.name || "",
  });

  const r = await sendWhatsappRaw(lead.phone, body, creds);
  if (!r.ok) return { sent: false, reason: r.error || "send-failed" };

  // שומרים את ההודעה בשרשור הליד + חותמים dedup — רק בשליחה מוצלחת, כדי
  // שכשל רגעי יאפשר ניסיון נוסף ב"אין מענה" הבא.
  await prisma.whatsappMessage.create({
    data: {
      clientId: lead.clientId,
      leadId: lead.id,
      direction: "out",
      body,
      authorName: "מענה אוטומטי",
      waMessageId: r.idMessage || null,
    },
  });
  await prisma.lead.update({
    where: { id: lead.id },
    data: { noAnswerReplyAt: new Date() },
  });
  return { sent: true };
}
