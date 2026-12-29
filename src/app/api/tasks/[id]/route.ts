import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, readJson, ApiError } from "@/lib/api";
import { syncTaskEvent, deleteTaskEvent } from "@/lib/gcal";
import { notifyLeadMeetingCanceled, moveLeadAfterMeetingCancel } from "@/lib/meetingLeadFlow";

export const dynamic = "force-dynamic";

async function scopedTask(id: string) {
  const user = await requireUser();
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) throw new ApiError(404, "משימה לא נמצאה");
  if (user.role !== "ADMIN") {
    if (task.clientId !== user.clientId || task.ownerSide !== "client") {
      throw new ApiError(403, "אין הרשאה למשימה זו");
    }
  }
  return { user, task };
}

const UpdateTask = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  clientId: z.string().nullable().optional(), // תיקון שיוך לקוח (משרד בלבד; null = פנימי)
  dueAt: z.string().optional(),
  durationMin: z.number().int().min(5).max(720).nullable().optional(),
  location: z.string().max(300).nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  status: z.enum(["open", "in_progress", "done", "canceled"]).optional(),
  priority: z.enum(["low", "normal", "urgent"]).optional(),
  reminder: z
    .object({
      channel: z.enum(["email", "sms", "whatsapp"]),
      minutesBefore: z.number().int().min(0).max(60 * 24 * 14),
    })
    .nullable()
    .optional(),
});

export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const { user, task } = await scopedTask(params.id);
  const body = UpdateTask.parse(await readJson(req));

  const dueAt = body.dueAt ? new Date(body.dueAt) : undefined;
  if (dueAt && isNaN(dueAt.getTime())) throw new ApiError(400, "מועד לא תקין");

  // ביטול פגישה המקושרת לליד → הודעת ביטול לליד + ניקוי תזכורות ממתינות.
  const isMeetingCancel =
    body.status === "canceled" &&
    task.status !== "canceled" &&
    task.type === "meeting" &&
    !!task.leadId;

  // תיקון שיוך לקוח — צד משרד בלבד; ליד מקושר שלא שייך ללקוח החדש מנותק.
  let clientChange: { clientId: string | null; leadId?: null } | undefined;
  if (body.clientId !== undefined && body.clientId !== task.clientId) {
    if (user.role !== "ADMIN") throw new ApiError(403, "שינוי שיוך לקוח — צד משרד בלבד");
    if (body.clientId) {
      const client = await prisma.client.findUnique({ where: { id: body.clientId }, select: { id: true } });
      if (!client) throw new ApiError(400, "לקוח לא נמצא");
    }
    clientChange = { clientId: body.clientId };
    if (task.leadId) {
      const lead = await prisma.lead.findUnique({ where: { id: task.leadId }, select: { clientId: true } });
      if (!lead || lead.clientId !== body.clientId) clientChange.leadId = null;
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const t = await tx.task.update({
      where: { id: task.id },
      data: {
        ...(clientChange ?? {}),
        title: body.title,
        description: body.description,
        dueAt,
        durationMin: body.durationMin,
        location: body.location,
        assigneeId: body.assigneeId,
        status: body.status,
        priority: body.priority,
        completedAt:
          body.status === "done" ? new Date() : body.status === "open" || body.status === "in_progress" ? null : undefined,
      },
    });

    // ביטול פגישה → למחוק תזכורות ממתינות (יום-לפני/יום-הפגישה לליד + תזכורות משימה).
    if (body.status === "canceled") {
      await tx.reminder.deleteMany({ where: { taskId: task.id, status: "pending" } });
    }

    // Replace pending reminder if requested (or when due date moved).
    if (body.reminder !== undefined) {
      await tx.reminder.deleteMany({
        where: { taskId: task.id, status: "pending" },
      });
      if (body.reminder) {
        await tx.reminder.create({
          data: {
            taskId: task.id,
            channel: body.reminder.channel,
            remindAt: new Date(
              (dueAt ?? task.dueAt).getTime() -
                body.reminder.minutesBefore * 60_000
            ),
          },
        });
      }
    } else if (dueAt) {
      // Shift pending reminders by the same delta the due date moved.
      const delta = dueAt.getTime() - task.dueAt.getTime();
      const pending = await tx.reminder.findMany({
        where: { taskId: task.id, status: "pending" },
      });
      for (const r of pending) {
        await tx.reminder.update({
          where: { id: r.id },
          data: { remindAt: new Date(r.remindAt.getTime() + delta) },
        });
      }
    }
    return t;
  });

  // דו-כיווני: עדכון/מחיקת האירוע המקושר ביומן Google.
  await syncTaskEvent(task.id);

  // הודעת ביטול לליד + החזרת סטטוס ל"לחזור בהמשך" — best-effort, אחרי שהביטול נשמר.
  if (isMeetingCancel) {
    await notifyLeadMeetingCanceled(task.id).catch(() => {});
    if (task.leadId) await moveLeadAfterMeetingCancel(task.leadId).catch(() => {});
  }

  return NextResponse.json({ task: updated });
});

export const DELETE = handle(async (_req, { params }: { params: { id: string } }) => {
  const { task } = await scopedTask(params.id);
  // מחיקת פגישה המקושרת לליד → הודעת ביטול לליד לפני המחיקה (צריך את פרטי הליד).
  if (task.type === "meeting" && task.leadId && task.status !== "canceled") {
    await notifyLeadMeetingCanceled(task.id).catch(() => {});
    await moveLeadAfterMeetingCancel(task.leadId).catch(() => {});
  }
  await prisma.task.delete({ where: { id: task.id } });
  await deleteTaskEvent(task);
  return NextResponse.json({ ok: true });
});
