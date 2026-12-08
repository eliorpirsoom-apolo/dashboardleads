import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handle, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { ensureDefaultStatusTemplate } from "@/lib/defaults";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/admin-ops/apply-default-statuses — add any template status that a
// client is MISSING (matched by name) to every active client. Non-destructive:
// never deletes, renames, recolors, reorders existing statuses, never changes a
// client's default, and never touches leads. Manager only.
export const POST = handle(async () => {
  await requireManager();
  await ensureDefaultStatusTemplate(prisma);

  const template = await prisma.defaultLeadStatus.findMany({ orderBy: { order: "asc" } });
  if (!template.length) throw new ApiError(400, "אין סטטוסי ברירת מחדל מוגדרים בתבנית");

  const clients = await prisma.client.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  let added = 0;
  const perClient: { client: string; added: number }[] = [];

  for (const c of clients) {
    const existing = await prisma.leadStatus.findMany({
      where: { clientId: c.id },
      select: { name: true, order: true },
    });
    const names = new Set(existing.map((s) => s.name));
    let nextOrder = existing.reduce((m, s) => Math.max(m, s.order), -1) + 1;

    let n = 0;
    for (const t of template) {
      if (names.has(t.name)) continue;
      await prisma.leadStatus.create({
        data: {
          clientId: c.id,
          name: t.name,
          color: t.color,
          systemKind: t.systemKind,
          order: nextOrder++,
          isDefault: false, // never create a second default for a client
        },
      });
      n++;
      added++;
    }
    if (n > 0) perClient.push({ client: c.name, added: n });
  }

  return NextResponse.json({ ok: true, clients: clients.length, added, perClient });
});
