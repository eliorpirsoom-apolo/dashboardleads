import { NextResponse } from "next/server";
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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const Patch = z.object({
  date: z.string().regex(DATE_RE, "תאריך לא תקין").optional(),
  facebook: z.boolean().optional(),
  instagram: z.boolean().optional(),
  tiktok: z.boolean().optional(),
  caption: z.string().max(5000).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
});

// PATCH /api/social-content/[id] — עדכון שדות / טוגל ערוץ (שמירה מיידית מהטבלה).
export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireAdmin();
  assertModule(user);
  const post = await prisma.socialPost.findUnique({ where: { id: params.id } });
  if (!post) throw new ApiError(404, "פוסט לא נמצא");
  const b = Patch.parse(await readJson(req));

  const data: Record<string, unknown> = {};
  if (b.date) data.date = b.date;
  if ("facebook" in b) data.facebook = b.facebook;
  if ("instagram" in b) data.instagram = b.instagram;
  if ("tiktok" in b) data.tiktok = b.tiktok;
  if ("caption" in b) data.caption = b.caption?.trim() || null;
  if ("note" in b) data.note = b.note?.trim() || null;

  const updated = await prisma.socialPost.update({
    where: { id: post.id },
    data,
    include: { client: { select: { id: true, name: true } } },
  });
  return NextResponse.json({ ok: true, post: updated });
});

// DELETE /api/social-content/[id] — מחיקת שורה.
export const DELETE = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireAdmin();
  assertModule(user);
  const post = await prisma.socialPost.findUnique({ where: { id: params.id } });
  if (!post) throw new ApiError(404, "פוסט לא נמצא");
  await prisma.socialPost.delete({ where: { id: post.id } });
  return NextResponse.json({ ok: true, deleted: true });
});
