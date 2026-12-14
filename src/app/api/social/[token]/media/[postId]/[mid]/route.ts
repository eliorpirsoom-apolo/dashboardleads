import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { parseMedia, serveUploadItem } from "@/lib/socialMedia";

export const dynamic = "force-dynamic";

// GET /api/social/[token]/media/[postId]/[mid] — הגשת מדיה דרך הקישור הציבורי (ללא התחברות).
// מוגבל אך ורק לפוסטים של הלקוח שאליו שייך הטוקן.
export async function GET(
  req: Request,
  { params }: { params: { token: string; postId: string; mid: string } }
) {
  try {
    if (!params.token || params.token.length < 20) throw new ApiError(404, "קישור לא תקין");
    const client = await prisma.client.findUnique({
      where: { socialShareToken: params.token },
      select: { id: true },
    });
    if (!client) throw new ApiError(404, "קישור לא נמצא");
    const post = await prisma.socialPost.findFirst({
      where: { id: params.postId, clientId: client.id },
      select: { mediaUrls: true },
    });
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
