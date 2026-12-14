import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, readJson, ApiError } from "@/lib/api";
import { connectWaInstance, disconnectWaInstance, clientWaCreds } from "@/lib/wa/instances";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// חיבור וואטסאפ בשירות-עצמי של הלקוח — תמיד scope=client, וה-clientId נלקח
// מהסשן בלבד (לעולם לא מגוף הבקשה). בעל החשבון בלבד (לא סוכן).
async function requireClientOwner() {
  const user = await requireUser();
  if (user.role === "ADMIN" || !user.clientId) throw new ApiError(400, "צד לקוח בלבד");
  if ((user as any).isAgent) throw new ApiError(403, "רק בעל החשבון יכול לנהל את חיבור הוואטסאפ");
  return user.clientId as string;
}

// GET — מצב החיבור של הלקוח המחובר (ללא apiToken).
export const GET = handle(async () => {
  const clientId = await requireClientOwner();
  const inst = await prisma.whatsappInstance.findUnique({
    where: { clientId },
    select: { idInstance: true, status: true, label: true, phone: true, lastError: true, expiresOn: true, updatedAt: true },
  });
  // active = מה שהמערכת באמת תשתמש בו (מרשם או מקור ישן).
  const active = Boolean(await clientWaCreds(clientId));
  return NextResponse.json({ connected: active, instance: inst });
});

const ConnectBody = z.object({
  idInstance: z.string().min(1).max(60),
  apiToken: z.string().min(1).max(200),
  label: z.string().max(120).nullable().optional(),
});

// POST — הלקוח מחבר את המופע שלו (מדביק idInstance + apiToken מחשבון Green API שלו).
export const POST = handle(async (req) => {
  const clientId = await requireClientOwner();
  const b = ConnectBody.parse(await readJson(req));
  const r = await connectWaInstance({
    scope: "client",
    clientId,
    idInstance: b.idInstance,
    apiToken: b.apiToken,
    label: b.label ?? null,
  });
  if (!r.ok) throw new ApiError(400, r.error || "החיבור נכשל");
  return NextResponse.json({ ok: true });
});

// DELETE — הלקוח מנתק את המופע שלו.
export const DELETE = handle(async () => {
  const clientId = await requireClientOwner();
  await disconnectWaInstance({ clientId });
  return NextResponse.json({ ok: true });
});
