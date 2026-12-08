import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const UpdateStatus = z.object({
  name: z.string().min(1).max(60).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  systemKind: z.enum(["new", "in_progress", "won", "lost", "duplicate"]).optional(),
  order: z.number().int().min(0).optional(),
  isDefault: z.boolean().optional(),
});

// PATCH /api/default-statuses/[id] — edit a template status (manager only).
export const PATCH = handle(async (req, { params }: { params: { id: string } }) => {
  await requireManager();
  const existing = await prisma.defaultLeadStatus.findUnique({ where: { id: params.id } });
  if (!existing) throw new ApiError(404, "סטטוס לא נמצא");

  const body = UpdateStatus.parse(await readJson(req));

  if (body.name && body.name !== existing.name) {
    const clash = await prisma.defaultLeadStatus.findUnique({ where: { name: body.name } });
    if (clash) throw new ApiError(409, "כבר קיים סטטוס בשם הזה בתבנית");
  }

  const status = await prisma.$transaction(async (tx) => {
    if (body.isDefault) {
      await tx.defaultLeadStatus.updateMany({ data: { isDefault: false } });
    }
    return tx.defaultLeadStatus.update({ where: { id: params.id }, data: body });
  });
  return NextResponse.json({ status });
});

// DELETE /api/default-statuses/[id] — remove a status from the template
// (manager only). Does NOT touch any client's existing statuses or leads.
export const DELETE = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireManager();
  const existing = await prisma.defaultLeadStatus.findUnique({ where: { id: params.id } });
  if (!existing) throw new ApiError(404, "סטטוס לא נמצא");
  await prisma.defaultLeadStatus.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
});
