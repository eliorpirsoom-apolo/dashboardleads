// ---------------------------------------------------------------------------
// תזמור בוט המכירות — נקודת הכניסה מהודעה נכנסת (אחרי נרמול). מגודר בכבדות:
// רץ רק אם נמצא ליד, הבוט של הפרויקט דלוק, והשיחה לא ב-opt-out. במצב יבש
// (dryRun, ברירת המחדל) מחושב הכול ומתועד ללוג — אך שום הודעה לא נשלחת ושום
// שליחה אמיתית לא מתבצעת. כתיבה למסד מוגבלת לטבלת LeadConversation החדשה.
// ---------------------------------------------------------------------------

import { prisma } from "@/lib/prisma";
import { aiConfigured, type ChatTurn } from "@/lib/ai";
import { runDryTurn, type ConversationState, type Slots } from "./engine";
import { generateBotReply } from "./reply";
import { type SalesBotKnowledge } from "./prompt";
import { normalizePhone, type NormalizedInbound } from "./inbound";

// תור בתמלול: מי דיבר, מה נאמר, מתי, וכוונה/האם נשלח (לתורי בוט).
export interface TranscriptTurn {
  role: "lead" | "bot";
  text: string;
  at: string; // ISO
  intent?: string;
  sent?: boolean; // תורי בוט: במצב יבש תמיד false
}

function appendTranscript(prev: string | null, turns: TranscriptTurn[]): string {
  let arr: TranscriptTurn[] = [];
  if (prev) {
    try {
      const v = JSON.parse(prev);
      if (Array.isArray(v)) arr = v as TranscriptTurn[];
    } catch {
      /* תמלול קודם לא תקין — מתחילים נקי */
    }
  }
  arr.push(...turns);
  // גבול בטיחות: שומרים עד 200 תורים אחרונים.
  if (arr.length > 200) arr = arr.slice(arr.length - 200);
  return JSON.stringify(arr);
}

export interface HandleResult {
  handled: boolean;
  reason?: string; // למה לא טופל (no_lead / no_bot / disabled / opted_out / no_text)
  leadId?: string;
  state?: ConversationState;
  replyIntent?: string;
  dryRun?: boolean;
  sent?: boolean; // תמיד false בשלב זה
}

// מאתר ליד לפי מספר הטלפון של השולח, בכמה פורמטים אפשריים.
async function findLeadByPhone(fromPhone: string | null) {
  const digits = normalizePhone(fromPhone);
  if (!digits) return null;
  const intl = digits.startsWith("0") ? "+972" + digits.slice(1) : null;
  const candidates = [fromPhone || "", digits, intl || ""].filter(Boolean);
  return prisma.lead.findFirst({
    where: { phone: { in: candidates } },
    orderBy: { receivedAt: "desc" },
    select: { id: true, projectId: true, fullName: true },
  });
}

function buildKnowledge(project: {
  name: string;
  brief: { overview: string | null; advantages: string | null; audienceFocus: string | null } | null;
  salesBot: {
    repName: string | null;
    developerName: string | null;
    apartmentsCount: number | null;
    balconySqm: number | null;
    occupancy: string | null;
    area: string | null;
    parking: number | null;
    systemPromptExtra: string | null;
  } | null;
  unitTypes: { name: string; rooms: number | null }[];
}): SalesBotKnowledge {
  const b = project.salesBot;
  return {
    projectName: project.name,
    repName: b?.repName ?? null,
    developerName: b?.developerName ?? null,
    overview: project.brief?.overview ?? null,
    advantages: project.brief?.advantages ?? null,
    audienceFocus: project.brief?.audienceFocus ?? null,
    apartmentsCount: b?.apartmentsCount ?? null,
    balconySqm: b?.balconySqm ?? null,
    occupancy: b?.occupancy ?? null,
    area: b?.area ?? null,
    parking: b?.parking ?? null,
    unitTypes: project.unitTypes,
    systemPromptExtra: b?.systemPromptExtra ?? null,
  };
}

// נקודת הכניסה. בטוחה להפעלה מכל webhook — לא זורקת כלפי מעלה (עוטפת שגיאות).
export async function maybeHandleSalesBot(inbound: NormalizedInbound): Promise<HandleResult> {
  try {
    const text = inbound.text?.trim() || "";
    if (!text) return { handled: false, reason: "no_text" };

    const lead = await findLeadByPhone(inbound.fromPhone);
    if (!lead || !lead.projectId) return { handled: false, reason: "no_lead" };

    const project = await prisma.project.findUnique({
      where: { id: lead.projectId },
      select: {
        name: true,
        brief: { select: { overview: true, advantages: true, audienceFocus: true } },
        salesBot: {
          select: {
            enabled: true,
            dryRun: true,
            repName: true,
            developerName: true,
            apartmentsCount: true,
            balconySqm: true,
            occupancy: true,
            area: true,
            parking: true,
            systemPromptExtra: true,
          },
        },
        unitTypes: { select: { name: true, rooms: true } },
      },
    });
    if (!project?.salesBot) return { handled: false, reason: "no_bot", leadId: lead.id };
    if (!project.salesBot.enabled) return { handled: false, reason: "disabled", leadId: lead.id };

    // טעינה/יצירה של מצב השיחה.
    const convo = await prisma.leadConversation.upsert({
      where: { leadId: lead.id },
      create: { leadId: lead.id, state: "engaged" },
      update: {},
    });
    if (convo.optedOut) return { handled: false, reason: "opted_out", leadId: lead.id };

    const prevSlots: Slots = convo.slots ? safeJson(convo.slots) : {};
    const turn = runDryTurn({
      state: convo.state as ConversationState,
      slots: prevSlots,
      incoming: text,
    });

    // עדכון מצב השיחה בלבד (טבלה חדשה — אין נגיעה בנתונים קיימים).
    await prisma.leadConversation.update({
      where: { leadId: lead.id },
      data: {
        state: turn.state,
        slots: JSON.stringify(turn.slots),
        messageCount: { increment: 1 },
        lastInboundAt: new Date(),
        optedOut: turn.state === "opted_out" ? true : convo.optedOut,
      },
    });

    const dryRun = project.salesBot.dryRun;

    // חישוב תשובת הבוט — רק אם יש כוונת מענה ו-OpenAI מוגדר. לא שולח לעולם
    // בשלב זה; במצב יבש מתעד ללוג בלבד.
    let replyPreview: string | null = null;
    if (turn.shouldReply && aiConfigured()) {
      const history: ChatTurn[] = [{ role: "user", content: text }];
      try {
        replyPreview = await generateBotReply({
          knowledge: buildKnowledge(project),
          history,
          replyIntent: turn.replyIntent,
        });
      } catch (e) {
        console.error("[salesbot:reply:error]", (e as Error).message);
      }
    }

    // תמלול: תור הליד, ואם חושבה תשובה — גם תור הבוט (במצב יבש sent=false).
    const now = new Date();
    const turns: TranscriptTurn[] = [{ role: "lead", text, at: now.toISOString() }];
    if (replyPreview) {
      turns.push({ role: "bot", text: replyPreview, at: new Date().toISOString(), intent: turn.replyIntent, sent: !dryRun });
    }
    await prisma.leadConversation.update({
      where: { leadId: lead.id },
      data: {
        transcript: appendTranscript(convo.transcript, turns),
        ...(replyPreview && !dryRun ? { lastOutboundAt: now } : {}),
      },
    });

    console.log(
      "[salesbot:dryturn]",
      JSON.stringify({
        leadId: lead.id,
        state: turn.state,
        replyIntent: turn.replyIntent,
        slots: turn.slots,
        dryRun,
        replyPreview: replyPreview ? replyPreview.slice(0, 500) : null,
      })
    );

    // שליחה אמיתית — טרם קיימת בכוונה. dryRun בולם כל שליחה.
    return {
      handled: true,
      leadId: lead.id,
      state: turn.state,
      replyIntent: turn.replyIntent,
      dryRun,
      sent: false,
    };
  } catch (e) {
    console.error("[salesbot:orchestrate:error]", (e as Error).message);
    return { handled: false, reason: "error" };
  }
}

function safeJson(s: string): Slots {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? (v as Slots) : {};
  } catch {
    return {};
  }
}
