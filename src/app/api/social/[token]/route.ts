import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { parseMedia, viewMedia } from "@/lib/socialMedia";

export const dynamic = "force-dynamic";

// GET /api/social/[token] — נתוני לוח התוכן של הלקוח, ציבורי (read-only, ללא התחברות).
export async function GET(_req: Request, { params }: { params: { token: string } }) {
  try {
    if (!params.token || params.token.length < 20) throw new ApiError(404, "קישור לא תקין");
    const client = await prisma.client.findUnique({
      where: { socialShareToken: params.token },
      select: { id: true, name: true },
    });
    if (!client) throw new ApiError(404, "קישור לא נמצא");

    const posts = await prisma.socialPost.findMany({
      where: { clientId: client.id },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        date: true,
        facebook: true,
        instagram: true,
        tiktok: true,
        caption: true,
        mediaUrls: true,
      },
    });

    return NextResponse.json({
      client: { name: client.name },
      posts: posts.map((p) => ({
        id: p.id,
        date: p.date,
        facebook: p.facebook,
        instagram: p.instagram,
        tiktok: p.tiktok,
        caption: p.caption,
        media: viewMedia(parseMedia(p.mediaUrls), `/api/social/${params.token}/media/${p.id}`),
      })),
    });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : 500;
    return NextResponse.json({ error: err instanceof ApiError ? err.message : "שגיאה" }, { status });
  }
}
