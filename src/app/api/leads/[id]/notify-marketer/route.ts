import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handle, ApiError } from "@/lib/api";
import { requireManager } from "@/lib/permissions";
import { sendLeadToMarketer } from "@/lib/hooks";

export const dynamic = "force-dynamic";

// POST /api/leads/[id]/notify-marketer — שליחה חוזרת של התראת הליד לוואטסאפ
// המשווק המשויך (אותה הודעה שנשלחת אוטומטית על ליד חדש/שיוך). שמור למנהל.
// שימושי כשליד הוזרם אך ההתראה למשווק לא יצאה (למשל וואטסאפ נפל באותו רגע).
export const POST = handle(async (_req, { params }: { params: { id: string } }) => {
  await requireManager();
  const lead = await prisma.lead.findUnique({
    where: { id: params.id },
    select: { id: true, assignee: { select: { name: true, whatsappPhone: true, active: true } } },
  });
  if (!lead) throw new ApiError(404, "ליד לא נמצא");
  if (!lead.assignee) throw new ApiError(400, "לליד אין משווק משויך");
  if (!lead.assignee.active) throw new ApiError(400, "המשווק המשויך מושבת");
  if (!lead.assignee.whatsappPhone) {
    throw new ApiError(400, "למשווק אין מספר וואטסאפ להתראות — הגדירו בכרטיס המשווק");
  }
  await sendLeadToMarketer(lead.id);
  return NextResponse.json({ ok: true, marketer: lead.assignee.name });
});
