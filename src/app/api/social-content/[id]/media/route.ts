import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireAdmin, readJson, ApiError } from "@/lib/api";
import { canAccessAdminModule } from "@/lib/adminModules";
import { parseMedia, serializeMedia, newMediaId, viewMedia, type MediaItem } from "@/lib/socialMedia";

export const dynamic = "force-dynamic";

function assertModule(user: Parameters<typeof canAccessAdminModule>[0]) {
  if (user.role === "ADMIN" && !canAccessAdminModule(user, "social-content")) {
    throw new ApiError(403, "אין לך הרשאה למודול תוכן סושיאל");
  }
}

const Attach = z.object({
  key: z.string().min(1).max(500),
  name: z.string().max(200).nullable().optional(),
  mime: z.string().max(100).nullable().optional(),
});

// POST /api/social-content/[id]/media — צירוף קובץ מדיה שהועלה (R2) לפוסט.
export const POST = handle(async (req, { params }: { params: { id: string } }) => {
  const user = await requireAdmin();
  assertModule(user);
  const post = await prisma.socialPost.findUnique({ where: { id: params.id } });
  if (!post) throw new ApiError(404, "פוסט לא נמצא");

  const b = Attach.parse(await readJson(req));
  // הקשחה: ה-key חייב להיות ב-namespace של אותו לקוח (נמנע צירוף קבצים זרים).
  if (!b.key.startsWith(`clients/${post.clientId}/`)) {
    throw new ApiError(400, "קובץ לא תקין");
  }

  const items = parseMedia(post.mediaUrls);
  const item: MediaItem = {
    id: newMediaId(),
    kind: "upload",
    name: b.name?.trim() || null,
    mime: b.mime?.trim() || null,
    key: b.key,
  };
  items.push(item);

  await prisma.socialPost.update({
    where: { id: post.id },
    data: { mediaUrls: serializeMedia(items) },
  });

  return NextResponse.json({ ok: true, media: viewMedia(items, `/api/social-content/${post.id}/media`) }, { status: 201 });
});
