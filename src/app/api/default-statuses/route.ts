import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, readJson, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { ensureDefaultStatusTemplate } from "@/lib/defaults";

export const dynamic = "force-dynamic";

// GET /api/default-statuses — the global default-status template (manager only).
export const GET = handle(async () => {
  await requireManager();
  await ensureDefaultStatusTemplate(prisma);
  const statuses = await prisma.defaultLeadStatus.findMany({ orderBy: { order: "asc" } });
  return NextResponse.json({ statuses });
});

const CreateStatus = z.object({
  name: z.string().min(1, "חסר שם סטטוס").max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "צבע לא תקין"),
  systemKind: z.enum(["new", "in_progress", "won", "lost", "duplicate"]),
});

// POST /api/default-statuses — add a status to the template (manager only).
export const POST = handle(async (req) => {
  await requireManager();
  const body = CreateStatus.parse(await readJson(req));

  const exists = await prisma.defaultLeadStatus.findUnique({ where: { name: body.name } });
  if (exists) throw new ApiError(409, "כבר קיים סטטוס בשם הזה בתבנית");

  const last = await prisma.defaultLeadStatus.findFirst({ orderBy: { order: "desc" } });
  const status = await prisma.defaultLeadStatus.create({
    data: {
      name: body.name,
      color: body.color,
      systemKind: body.systemKind,
      order: (last?.order ?? -1) + 1,
    },
  });
  return NextResponse.json({ status }, { status: 201 });
});
