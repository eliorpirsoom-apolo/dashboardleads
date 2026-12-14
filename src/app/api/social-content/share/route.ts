import { NextResponse } from "next/server";
import { randomUUID, randomBytes } from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireAdmin, readJson, ApiError } from "@/lib/api";
import { canAccessAdminModule } from "@/lib/adminModules";

export const dynamic = "force-dynamic";

function assertModule(user: Parameters<typeof canAccessAdminModule>[0]) {
  if (user.role === "ADMIN" && !canAccessAdminModule(user, "social-content")) {
    throw new ApiError(403, "אין לך הרשאה למודול תוכן סושיאל");
  }
}

function newToken(): string {
  return (randomUUID() + randomBytes(9).toString("hex")).replace(/-/g, "");
}

// GET /api/social-content/share?clientId — הטוקן הנוכחי (או null).
export const GET = handle(async (req) => {
  const user = await requireAdmin();
  assertModule(user);
  const clientId = new URL(req.url).searchParams.get("clientId") || "";
  if (!clientId) throw new ApiError(400, "חסר מזהה לקוח");
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { socialShareToken: true } });
  if (!client) throw new ApiError(404, "לקוח לא נמצא");
  return NextResponse.json({ token: client.socialShareToken });
});

const Post = z.object({ clientId: z.string().min(1), rotate: z.boolean().optional() });

// POST /api/social-content/share — יצירת קישור (אם חסר) או רענון (rotate=true).
export const POST = handle(async (req) => {
  const user = await requireAdmin();
  assertModule(user);
  const b = Post.parse(await readJson(req));
  const client = await prisma.client.findUnique({ where: { id: b.clientId }, select: { socialShareToken: true } });
  if (!client) throw new ApiError(404, "לקוח לא נמצא");

  let token = client.socialShareToken;
  if (!token || b.rotate) {
    token = newToken();
    await prisma.client.update({ where: { id: b.clientId }, data: { socialShareToken: token } });
  }
  return NextResponse.json({ token });
});

// DELETE /api/social-content/share?clientId — ביטול הקישור (הופך את הקישור הישן לבלתי תקף).
export const DELETE = handle(async (req) => {
  const user = await requireAdmin();
  assertModule(user);
  const clientId = new URL(req.url).searchParams.get("clientId") || "";
  if (!clientId) throw new ApiError(400, "חסר מזהה לקוח");
  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) throw new ApiError(404, "לקוח לא נמצא");
  await prisma.client.update({ where: { id: clientId }, data: { socialShareToken: null } });
  return NextResponse.json({ ok: true });
});
