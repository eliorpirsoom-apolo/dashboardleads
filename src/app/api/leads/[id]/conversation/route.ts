import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, scopeClientId, ApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

const parseArr = (s: string | null): unknown[] => {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
const parseObj = (s: string | null): Record<string, unknown> => {
  if (!s) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

// GET /api/leads/[id]/conversation — שיחת בוט המכירות של הליד (אם קיימת).
export const GET = handle(async (_req, { params }: { params: { id: string } }) => {
  const user = await requireUser();
  const lead = await prisma.lead.findUnique({
    where: { id: params.id },
    select: { id: true, clientId: true },
  });
  if (!lead) throw new ApiError(404, "ליד לא נמצא");
  scopeClientId(user, lead.clientId);

  const convo = await prisma.leadConversation.findUnique({ where: { leadId: lead.id } });
  if (!convo) return NextResponse.json({ conversation: null });

  return NextResponse.json({
    conversation: {
      state: convo.state,
      slots: parseObj(convo.slots),
      transcript: parseArr(convo.transcript),
      messageCount: convo.messageCount,
      lastInboundAt: convo.lastInboundAt,
      lastOutboundAt: convo.lastOutboundAt,
      optedOut: convo.optedOut,
      handoffReason: convo.handoffReason,
      sessionExpiresAt: convo.sessionExpiresAt,
      updatedAt: convo.updatedAt,
    },
  });
});
