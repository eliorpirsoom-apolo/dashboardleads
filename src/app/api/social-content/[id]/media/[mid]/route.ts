import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handle, requireAdmin, ApiError } from "@/lib/api";
import { canAccessAdminModule } from "@/lib/adminModules";
import { parseMedia, serializeMedia, serveUploadItem } from "@/lib/socialMedia";
import { deleteObject } from "@/lib/storage";

export const dynamic = "force-dynamic";

function assertModule(user: Parameters<typeof canAccessAdminModule>[0]) {
  if (user.role === "ADMIN" && !canAccessAdminModule(user, "social-content")) {
    throw new ApiError(403, "אין לך הרשאה למודול תוכן סושיאל");
  }
}

// GET /api/social-content/[id]/media/[mid] — הגשת המדיה (משרד). ?download=1 להורדה.
export async function GET(req: Request, { params }: { params: { id: string; mid: string } }) {
  try {
    const user = await requireAdmin();
    assertModule(user);
    const post = await prisma.socialPost.findUnique({ where: { id: params.id }, select: { mediaUrls: true } });
    if (!post) throw new ApiError(404, "פוסט לא נמצא");
    const item = parseMedia(post.mediaUrls).find((m) => m.id === params.mid);
    if (!item) throw new ApiError(404, "מדיה לא נמצאה");
    const download = new URL(req.url).searchParams.get("download") === "1";
    return await serveUploadItem(item, download);
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500;
    return NextResponse.json({ error: err instanceof ApiError ? err.message : "שגיאה" }, { status });
  }
}

// DELETE /api/social-content/[id]/media/[mid] — הסרת פריט מדיה (ומחיקת הקובץ מהאחסון).
export const DELETE = handle(async (_req, { params }: { params: { id: string; mid: string } }) => {
  const user = await requireAdmin();
  assertModule(user);
  const post = await prisma.socialPost.findUnique({ where: { id: params.id }, select: { id: true, mediaUrls: true } });
  if (!post) throw new ApiError(404, "פוסט לא נמצא");
  const items = parseMedia(post.mediaUrls);
  const item = items.find((m) => m.id === params.mid);
  if (!item) throw new ApiError(404, "מדיה לא נמצאה");

  const next = items.filter((m) => m.id !== params.mid);
  await prisma.socialPost.update({ where: { id: post.id }, data: { mediaUrls: next.length ? serializeMedia(next) : null } });
  // מחיקת הקובץ מהאחסון רק אם הועלה על-ידינו (upload). external לא נמחק.
  if (item.kind === "upload" && item.key) {
    await deleteObject(item.key).catch(() => {});
  }
  return NextResponse.json({ ok: true });
});
