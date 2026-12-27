import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handle } from "@/lib/api";
import { requireManager } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// GET /api/admin-ops/wa-inbound-log?phone=&limit= — אבחון קליטת וואטסאפ.
// מחזיר את רשומות הקליטה האחרונות (לכל הודעה נכנסת) עם המסלול שאליו נותבה
// (reason), כדי לראות בדיוק מה קרה לכל הודעה — בלי תלות ב-Vercel Logs.
export const GET = handle(async (req) => {
  await requireManager();
  const url = new URL(req.url);
  const phoneRaw = (url.searchParams.get("phone") || "").replace(/\D/g, "");
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 40, 1), 200);

  const where = phoneRaw ? { phone: { contains: phoneRaw } } : {};
  const rows = await prisma.whatsappInboundLog.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      createdAt: true,
      phone: true,
      senderName: true,
      typeMessage: true,
      bodyPreview: true,
      instanceId: true,
      reason: true,
      stored: true,
    },
  });

  return NextResponse.json({ rows });
});
