import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { audit } from "@/lib/audit";
import {
  connectWaInstance,
  disconnectWaInstance,
  listWaInstances,
  agencyWaCreds,
} from "@/lib/wa/instances";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// GET /api/admin-ops/wa-instances — כל המופעים + מצב מופע הסוכנות + רשימות
// לקוחות/פרויקטים לטופס החיבור. מנהל בלבד. apiToken לעולם לא מוחזר.
export const GET = handle(async () => {
  await requireManager();
  const [instances, clients, projects] = await Promise.all([
    listWaInstances(),
    prisma.client.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.project.findMany({
      select: { id: true, name: true, client: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const agency = agencyWaCreds();
  return NextResponse.json({
    instances,
    agency: { configured: Boolean(agency), idInstance: agency?.id ?? null },
    clients,
    projects: projects.map((p) => ({ id: p.id, name: p.name, clientName: p.client?.name ?? null })),
  });
});

const ConnectBody = z.object({
  scope: z.enum(["client", "project"]),
  clientId: z.string().optional(),
  projectId: z.string().optional(),
  idInstance: z.string().min(1).max(60),
  apiToken: z.string().min(1).max(200),
  label: z.string().max(120).nullable().optional(),
});

// POST /api/admin-ops/wa-instances — חיבור מופע לרמה (לקוח/פרויקט). מנהל בלבד.
export const POST = handle(async (req) => {
  const actor = await requireManager();
  const b = ConnectBody.parse(await readJson(req));

  if (b.scope === "client") {
    if (!b.clientId) throw new ApiError(400, "חסר מזהה לקוח");
    const c = await prisma.client.findUnique({ where: { id: b.clientId }, select: { id: true } });
    if (!c) throw new ApiError(404, "לקוח לא נמצא");
  } else {
    if (!b.projectId) throw new ApiError(400, "חסר מזהה פרויקט");
    const p = await prisma.project.findUnique({ where: { id: b.projectId }, select: { id: true } });
    if (!p) throw new ApiError(404, "פרויקט לא נמצא");
  }

  const r = await connectWaInstance({
    scope: b.scope,
    clientId: b.clientId,
    projectId: b.projectId,
    idInstance: b.idInstance,
    apiToken: b.apiToken,
    label: b.label ?? null,
  });
  if (!r.ok) throw new ApiError(400, r.error || "החיבור נכשל");

  await audit(actor, "wa_instance_connected", "whatsapp_instance", b.scope === "client" ? b.clientId! : b.projectId!, `${b.scope}`);
  return NextResponse.json({ ok: true });
});

// DELETE /api/admin-ops/wa-instances?clientId=.. | ?projectId=.. — ניתוק מופע. מנהל בלבד.
export const DELETE = handle(async (req) => {
  const actor = await requireManager();
  const sp = new URL(req.url).searchParams;
  const clientId = sp.get("clientId") || undefined;
  const projectId = sp.get("projectId") || undefined;
  if (!clientId && !projectId) throw new ApiError(400, "חסר מזהה לקוח/פרויקט");
  await disconnectWaInstance({ clientId, projectId });
  await audit(actor, "wa_instance_disconnected", "whatsapp_instance", clientId || projectId || "", clientId ? "client" : "project");
  return NextResponse.json({ ok: true });
});
