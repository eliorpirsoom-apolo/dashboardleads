import { NextResponse } from "next/server";
import { z } from "zod";
import { handle, requireAdmin, readJson, ApiError } from "@/lib/api";
import { canAccessAdminModule } from "@/lib/adminModules";
import { syncPublishedContent, clientsWithSocialAccounts } from "@/lib/social/contentIngest";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const Body = z.object({ clientId: z.string().min(1).optional() });

// POST /api/admin-ops/social-content-sync — משיכה ידנית של פוסטים שפורסמו.
// עם clientId: לקוח יחיד. בלי: כל הלקוחות עם חשבון פעיל. מנהל מודול בלבד.
export const POST = handle(async (req) => {
  const user = await requireAdmin();
  if (user.role === "ADMIN" && !canAccessAdminModule(user, "social-content")) {
    throw new ApiError(403, "אין לך הרשאה למודול תוכן סושיאל");
  }
  const b = Body.parse(await readJson(req));

  const ids = b.clientId ? [b.clientId] : await clientsWithSocialAccounts();
  let facebook = 0;
  let instagram = 0;
  const errors: string[] = [];
  for (const id of ids) {
    const r = await syncPublishedContent(id);
    facebook += r.facebook;
    instagram += r.instagram;
    errors.push(...r.errors);
  }
  return NextResponse.json({ ok: true, clients: ids.length, facebook, instagram, errors });
});
