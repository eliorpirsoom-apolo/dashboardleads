import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, scopeClientId, readJson, ApiError } from "@/lib/api";
import { onLeadStatusChanged } from "@/lib/hooks";
import { recordActivity } from "@/lib/leadActivity";
import { allowedProjectIds, leadProjectWhere, projectAllowed } from "@/lib/projectScope";
import { assertNotAgent, isManager } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import { forwardLeadOutbound } from "@/lib/leadForward";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BulkAction = z.object({
  clientId: z.string().optional(),
  ids: z.array(z.string().min(1)).min(1, "לא נבחרו לידים").max(200),
  action: z.enum(["set_status", "assign", "archive", "restore", "set_project", "delete", "forward"]),
  statusId: z.string().optional(),
  assigneeId: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
});

// POST /api/leads/bulk — one action on many selected leads.
// Status changes go one-by-one so the inventory/automation hooks still fire.
export const POST = handle(async (req) => {
  const user = await requireUser();
  const body = BulkAction.parse(await readJson(req));
  const clientId = scopeClientId(user, body.clientId);
  const allowed = await allowedProjectIds(user);

  const leads = await prisma.lead.findMany({
    where: { id: { in: body.ids }, clientId, ...leadProjectWhere(allowed) },
  });
  if (leads.length === 0) throw new ApiError(404, "לא נמצאו לידים");

  if (body.action === "delete") {
    // מחיקה לצמיתות — שמור לבעלים/מנהל. הערות/פעילות בקסקייד; משימות/הודעות מנותקות.
    assertNotAgent(user, "מחיקת לידים לצמיתות");
    // לידים מפייסבוק: מחיקה גם אצל מטא — עובדת רק על לידי בדיקה (מטא מסרבת
    // למחוק לידים אמיתיים), ומונעת שהמשיכה המחזורית תייבא את ליד הבדיקה מחדש.
    const external = leads.filter((l) => l.externalId).slice(0, 50);
    if (external.length) {
      const page = await prisma.metaPage.findFirst({
        where: { clientId, active: true },
        select: { pageToken: true },
      });
      if (page) {
        await Promise.all(
          external.map((l) =>
            fetch(
              `https://graph.facebook.com/v21.0/${l.externalId}?access_token=${encodeURIComponent(page.pageToken)}`,
              { method: "DELETE" }
            ).catch(() => {})
          )
        );
      }
    }
    await audit(
      user,
      "leads_deleted",
      "client",
      clientId,
      `${leads.length} לידים לצמיתות: ${leads.slice(0, 12).map((l) => `#${l.number}`).join(", ")}${leads.length > 12 ? " …" : ""}`
    ).catch(() => {});
    await prisma.lead.deleteMany({ where: { id: { in: leads.map((l) => l.id) } } });
    return NextResponse.json({ ok: true, affected: leads.length, deleted: true });
  }

  if (body.action === "forward") {
    // שיגור חוזר ליעדים החיצוניים (n2u / CRM) — שמור למנהל המשרד, כמו השיגור הבודד.
    if (!isManager(user)) throw new ApiError(403, "שיגור ליעדים חיצוניים שמור למנהל המשרד");
    if (leads.length > 100) throw new ApiError(400, "לשיגור חוזר — עד 100 לידים בכל פעם");
    let okCount = 0; // נשלח בהצלחה לפחות ליעד אחד
    let noTargetCount = 0; // אין יעד מתאים (לרוב: לא משויך לפרויקט עם יעד)
    let failedCount = 0; // יש יעד אך כל המסירות נכשלו
    for (const lead of leads) {
      const r = await forwardLeadOutbound(lead.id); // לא זורק — מתעד ב-LeadForwardLog
      if (r.results.length === 0) noTargetCount++;
      else if (r.sent > 0) okCount++;
      else failedCount++;
    }
    return NextResponse.json({ ok: true, affected: leads.length, okCount, noTargetCount, failedCount });
  }

  if (body.action === "set_status") {
    if (!body.statusId) throw new ApiError(400, "חסר סטטוס יעד");
    const status = await prisma.leadStatus.findUnique({ where: { id: body.statusId } });
    if (!status || status.clientId !== clientId) throw new ApiError(400, "סטטוס לא תקין");
    for (const lead of leads) {
      if (lead.statusId === body.statusId) continue;
      const prev = lead.statusId
        ? await prisma.leadStatus.findUnique({ where: { id: lead.statusId } })
        : null;
      await prisma.lead.update({
        where: { id: lead.id },
        data: { statusId: body.statusId },
      });
      await recordActivity(lead.id, user.name, "status", {
        fromValue: prev?.name ?? null,
        toValue: status.name,
        note: "פעולה מרובה",
      });
      await onLeadStatusChanged(lead.id, lead.statusId, body.statusId, user.name);
    }
  } else if (body.action === "assign") {
    if (body.assigneeId) {
      const assignee = await prisma.user.findUnique({ where: { id: body.assigneeId } });
      if (!assignee || assignee.clientId !== clientId) {
        throw new ApiError(400, "המטפל חייב להיות משתמש של הלקוח");
      }
    }
    const next = body.assigneeId
      ? await prisma.user.findUnique({ where: { id: body.assigneeId } })
      : null;
    await prisma.lead.updateMany({
      where: { id: { in: leads.map((l) => l.id) } },
      data: { assigneeId: body.assigneeId ?? null },
    });
    for (const lead of leads) {
      await recordActivity(lead.id, user.name, "assign", {
        toValue: next?.name ?? "ללא מטפל",
        note: "פעולה מרובה",
      });
    }
  } else if (body.action === "set_project") {
    const projectId = body.projectId ?? null;
    if (projectId) {
      const proj = await prisma.project.findUnique({ where: { id: projectId } });
      if (!proj || proj.clientId !== clientId) throw new ApiError(400, "פרויקט לא תקין");
    }
    if (!projectAllowed(allowed, projectId)) {
      throw new ApiError(403, "אין גישה לפרויקט הזה");
    }
    const next = projectId
      ? await prisma.project.findUnique({ where: { id: projectId } })
      : null;
    await prisma.lead.updateMany({
      where: { id: { in: leads.map((l) => l.id) } },
      data: { projectId },
    });
    for (const lead of leads) {
      if (lead.projectId === projectId) continue;
      await recordActivity(lead.id, user.name, "project", {
        toValue: next?.name ?? "ללא פרויקט",
        note: "פעולה מרובה",
      });
    }
  } else {
    const toArchived = body.action === "archive";
    await prisma.lead.updateMany({
      where: { id: { in: leads.map((l) => l.id) } },
      data: { archived: toArchived },
    });
    for (const lead of leads) {
      await recordActivity(lead.id, user.name, toArchived ? "archive" : "restore", {
        note: "פעולה מרובה",
      });
    }
  }

  return NextResponse.json({ ok: true, affected: leads.length });
});
