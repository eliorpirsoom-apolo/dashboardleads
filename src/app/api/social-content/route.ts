import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireAdmin, readJson, ApiError } from "@/lib/api";
import { canAccessAdminModule } from "@/lib/adminModules";
import { parseMedia, viewMedia } from "@/lib/socialMedia";

export const dynamic = "force-dynamic";

// עובד-משרד שהוגבל ממודול "תוכן סושיאל" נחסם גם ב-API.
function assertModule(user: Parameters<typeof canAccessAdminModule>[0]) {
  if (user.role === "ADMIN" && !canAccessAdminModule(user, "social-content")) {
    throw new ApiError(403, "אין לך הרשאה למודול תוכן סושיאל");
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLATFORMS = ["facebook", "instagram", "tiktok"] as const;

function shape(p: any) {
  return {
    id: p.id,
    clientId: p.clientId,
    client: p.client,
    date: p.date,
    facebook: p.facebook,
    instagram: p.instagram,
    tiktok: p.tiktok,
    caption: p.caption,
    note: p.note,
    media: viewMedia(parseMedia(p.mediaUrls), `/api/social-content/${p.id}/media`),
    source: p.source,
    permalink: p.permalink,
    createdAt: p.createdAt,
  };
}

// GET /api/social-content?clientId&platform&q — רשימת פוסטים (חדש-למעלה).
export const GET = handle(async (req) => {
  const user = await requireAdmin();
  assertModule(user);
  const p = new URL(req.url).searchParams;
  const where: Record<string, unknown> = {};
  if (p.get("clientId")) where.clientId = p.get("clientId");
  const platform = p.get("platform");
  if (platform && (PLATFORMS as readonly string[]).includes(platform)) {
    where[platform] = true;
  }
  // סינון שנה — התאריך הוא מחרוזת "YYYY-MM-DD" אז השוואה לקסיקוגרפית מספיקה.
  const year = p.get("year");
  if (year && /^\d{4}$/.test(year)) {
    where.date = { gte: `${year}-01-01`, lte: `${year}-12-31` };
  }
  const q = p.get("q")?.trim();
  if (q) {
    where.OR = [{ caption: { contains: q } }, { client: { name: { contains: q } } }];
  }
  const posts = await prisma.socialPost.findMany({
    where,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: { client: { select: { id: true, name: true } } },
  });
  return NextResponse.json({ posts: posts.map(shape) });
});

const Create = z.object({
  clientId: z.string().min(1),
  date: z.string().regex(DATE_RE, "תאריך לא תקין"),
  facebook: z.boolean().optional(),
  instagram: z.boolean().optional(),
  tiktok: z.boolean().optional(),
  caption: z.string().max(5000).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
});

// POST /api/social-content — יצירת פוסט/שורה חדשה.
export const POST = handle(async (req) => {
  const user = await requireAdmin();
  assertModule(user);
  const b = Create.parse(await readJson(req));

  const client = await prisma.client.findUnique({ where: { id: b.clientId } });
  if (!client) throw new ApiError(404, "לקוח לא נמצא");

  const post = await prisma.socialPost.create({
    data: {
      clientId: b.clientId,
      date: b.date,
      facebook: b.facebook ?? false,
      instagram: b.instagram ?? false,
      tiktok: b.tiktok ?? false,
      caption: b.caption?.trim() || null,
      note: b.note?.trim() || null,
      createdById: user.id,
    },
    include: { client: { select: { id: true, name: true } } },
  });
  return NextResponse.json({ post: shape(post) }, { status: 201 });
});
