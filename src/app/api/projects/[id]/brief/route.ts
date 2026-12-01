import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, scopeClientId, readJson, ApiError } from "@/lib/api";
import { assertNotAgent } from "@/lib/permissions";
import { allowedProjectIds } from "@/lib/projectScope";

export const dynamic = "force-dynamic";

// בריף הפרויקט גלוי לכל המשרד ונערך ע"י כל הצוות עם גישה לפרויקט (לא סוכן-לקוח).
async function scopedProject(id: string) {
  const user = await requireUser();
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) throw new ApiError(404, "פרויקט לא נמצא");
  scopeClientId(user, project.clientId);
  const allowed = await allowedProjectIds(user);
  if (allowed && !allowed.includes(project.id)) throw new ApiError(403, "הפרויקט לא משויך אליך");
  return { user, project };
}

const clamp = z.string().max(8000).nullable().optional();
const Save = z.object({
  overview: clamp,
  advantages: clamp,
  disadvantages: clamp,
  audienceFocus: clamp,
  notes: clamp,
});

const clean = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

// PUT /api/projects/[id]/brief — יצירה/עדכון של בריף הפרויקט (upsert).
export const PUT = handle(async (req, { params }: { params: { id: string } }) => {
  const { user, project } = await scopedProject(params.id);
  assertNotAgent(user);
  const b = Save.parse(await readJson(req));

  const data = {
    overview: clean(b.overview),
    advantages: clean(b.advantages),
    disadvantages: clean(b.disadvantages),
    audienceFocus: clean(b.audienceFocus),
    notes: clean(b.notes),
    updatedById: user.id,
    updatedByName: user.name,
  };

  const brief = await prisma.projectBrief.upsert({
    where: { projectId: project.id },
    create: { projectId: project.id, ...data },
    update: data,
  });

  return NextResponse.json({ brief });
});
