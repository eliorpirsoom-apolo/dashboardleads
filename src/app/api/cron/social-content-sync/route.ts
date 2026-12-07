import { NextResponse } from "next/server";
import { syncPublishedContent, clientsWithConnectedPages } from "@/lib/social/contentIngest";
import { prisma } from "@/lib/prisma";
import { touchCronHeartbeat, reportExternalIssue, resolveExternalIssue } from "@/lib/health";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// ---------------------------------------------------------------------------
// תוכן סושיאל פאזה A — משיכת פוסטים שפורסמו בפייסבוק+אינסטגרם, פעם ביום.
// לולאה על הלקוחות שיש להם חשבון סושיאל פעיל; שגיאת API אמיתית → התראת בריאות.
// ---------------------------------------------------------------------------

function authorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  return req.headers.get("authorization") === `Bearer ${secret}`;
}

export async function GET(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  await touchCronHeartbeat("social-content-sync");

  const clientIds = await clientsWithConnectedPages();
  const results: Record<string, unknown> = {};
  let fb = 0;
  let ig = 0;
  for (const clientId of clientIds) {
    const client = await prisma.client.findUnique({ where: { id: clientId }, select: { name: true } });
    const name = client?.name ?? clientId;
    try {
      const r = await syncPublishedContent(clientId);
      fb += r.facebook;
      ig += r.instagram;
      results[name] = r;
      if (r.errors.length) {
        await reportExternalIssue(
          `ext:social-content:${clientId}`,
          `סנכרון תוכן סושיאל — ${name}`,
          r.errors.join(" · ").slice(0, 300)
        );
      } else {
        await resolveExternalIssue(`ext:social-content:${clientId}`);
      }
    } catch (err) {
      const message = String((err as Error)?.message ?? err).slice(0, 180);
      results[name] = { error: message };
      await reportExternalIssue(`ext:social-content:${clientId}`, `סנכרון תוכן סושיאל — ${name}`, message);
    }
  }

  return NextResponse.json({ clients: clientIds.length, facebook: fb, instagram: ig, results });
}
