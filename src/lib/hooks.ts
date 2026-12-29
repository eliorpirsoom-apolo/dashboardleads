import { prisma } from "./prisma";
import { sendMessage, renderTemplate, type Channel } from "./messaging";
import { parseMsgConfig, effectiveFlags, effectiveChannels } from "./messagingConfig";
import { forwardLeadOutbound } from "./leadForward";

// התראת "ליד חדש" למשתמשי הלקוח — לפי הרשאות הדיוור (leadAlerts + ערוצים אפקטיביים).
// מיוצאת גם לשליחה חוזרת ידנית (POST /api/leads/[id]/resend-alerts).
export async function sendNewLeadAlert(leadId: string): Promise<void> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      client: { select: { name: true, messagingConfig: true } },
      source: { select: { name: true } },
    },
  });
  if (!lead) return;
  const cfg = parseMsgConfig(lead.client?.messagingConfig);
  if (!effectiveFlags(cfg).leadAlerts) return;
  const channels = effectiveChannels(cfg);
  if (channels.length === 0) return;

  const users = await prisma.user.findMany({
    where: { clientId: lead.clientId, active: true },
    select: { email: true, phone: true },
  });
  const body =
    `📩 ליד חדש${lead.source?.name ? ` מ-${lead.source.name}` : ""}:\n` +
    `${lead.fullName ?? "ללא שם"}${lead.phone ? ` · ${lead.phone}` : ""}` +
    `${lead.email ? ` · ${lead.email}` : ""}` +
    `${lead.city ? `\nעיר: ${lead.city}` : ""}`;
  for (const ch of channels) {
    for (const u of users) {
      const to = ch === "email" ? u.email : u.phone ?? "";
      if (!to) continue;
      await sendMessage({
        channel: ch as Channel,
        to,
        subject: "ליד חדש 📩",
        body,
        kind: "automation",
        clientId: lead.clientId,
        leadId: lead.id,
      }).catch(() => {});
    }
  }
}

// התראת ליד חדש לוואטסאפ הייעודי של המשווק המשויך (User.whatsappPhone).
// התראה תפעולית פנימית לצוות — לא כפופה להרשאות הדיוור של הלקוח.
// אין מספר מוגדר → לא נשלח (הגדרת המספר = ההפעלה).
// נקראת גם משיוך ידני של ליד למטפל (PATCH /api/leads/[id]).
export async function sendLeadToMarketer(leadId: string): Promise<void> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      assignee: { select: { name: true, whatsappPhone: true, active: true } },
      source: { select: { name: true } },
      project: { select: { name: true } },
      client: { select: { name: true } },
    },
  });
  if (!lead?.assignee?.whatsappPhone || !lead.assignee.active) return;

  const when = new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(lead.receivedAt);

  // הנוסח שקבע המשרד — שורות בלי ערך מושמטות.
  const details: (string | null)[] = [
    lead.fullName ? `שם: ${lead.fullName}` : null,
    lead.phone ? `טלפון: ${lead.phone}` : null,
    lead.city ? `עיר: ${lead.city}` : null,
    lead.project?.name ? `פרויקט: ${lead.project.name}` : null,
    lead.source?.name ? `מקור: ${lead.source.name}` : null,
  ];
  const body =
    `היי, איזה כיף! קיבלת ליד חדש 😉\n\n` +
    `בתאריך: ${when}\n` +
    `פרטי הליד\n` +
    details.filter(Boolean).join("\n") +
    `\n\n☎️ זה הזמן לחייג ולסגור את הליד לפני שיתקרר, כמובן לא לשכוח לעדכן את הסטטוס בטבלה.`;
  await sendMessage({
    channel: "whatsapp",
    to: lead.assignee.whatsappPhone,
    subject: "ליד חדש — למשווק",
    body,
    kind: "automation",
    clientId: lead.clientId,
    leadId: lead.id,
  }).catch(() => {});
}

// התראת "פנייה חוזרת" למשווק: ליד קיים שפנה שוב (כפילות 24ש') הוא ליד חם.
// אותם כללים כמו התראת ליד חדש — אין וואטסאפ מוגדר → לא נשלח.
export async function notifyRepeatInquiry(leadId: string, viaSource: string): Promise<void> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      assignee: { select: { name: true, whatsappPhone: true, active: true } },
      project: { select: { name: true } },
    },
  });
  if (!lead?.assignee?.whatsappPhone || !lead.assignee.active) return;

  const details: (string | null)[] = [
    lead.fullName ? `שם: ${lead.fullName}` : null,
    lead.phone ? `טלפון: ${lead.phone}` : null,
    lead.city ? `עיר: ${lead.city}` : null,
    lead.project?.name ? `פרויקט: ${lead.project.name}` : null,
    `פנה שוב דרך: ${viaSource}`,
  ];
  const body =
    `🔁 ליד חם! ליד קיים פנה שוב 🔥\n\n` +
    details.filter(Boolean).join("\n") +
    `\n\n☎️ מתעניין שחוזר פעמיים = כוונה אמיתית. שווה לחייג עכשיו.`;
  await sendMessage({
    channel: "whatsapp",
    to: lead.assignee.whatsappPhone,
    subject: "פנייה חוזרת — למשווק",
    body,
    kind: "automation",
    clientId: lead.clientId,
    leadId: lead.id,
  }).catch(() => {});
}

// ---------------------------------------------------------------------------
// Domain hooks — fired on lead lifecycle events.
//
// 1. Inventory automation (real-estate): a lead linked to a unit type
//    entering a "won" status decrements available stock; leaving "won"
//    restores it. Every change is audited in InventoryEvent.
// 2. Automations: client-defined rules (lead_created / status_changed)
//    send templated messages through the messaging layer.
// ---------------------------------------------------------------------------

async function systemKindOf(statusId: string | null): Promise<string | null> {
  if (!statusId) return null;
  const s = await prisma.leadStatus.findUnique({ where: { id: statusId } });
  return s?.systemKind ?? null;
}

/**
 * Handle a lead's status transition. Call AFTER the lead row is updated.
 * `actorName` lands in the inventory audit trail.
 */
export async function onLeadStatusChanged(
  leadId: string,
  prevStatusId: string | null,
  nextStatusId: string | null,
  actorName: string
): Promise<void> {
  if (prevStatusId === nextStatusId) return;

  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return;

  const [prevKind, nextKind] = await Promise.all([
    systemKindOf(prevStatusId),
    systemKindOf(nextStatusId),
  ]);

  // --- Inventory automation (only when the lead is tied to a unit type) ----
  if (lead.unitTypeId && prevKind !== "won" && nextKind === "won") {
    await prisma.$transaction(async (tx) => {
      const unit = await tx.unitType.findUnique({
        where: { id: lead.unitTypeId! },
      });
      if (!unit) return;
      // עדכון מותנה אטומי: מגדילים רק אם soldUnits < totalUnits. שתי עסקאות
      // מקבילות על אותו טיפוס לא יחרגו מהמלאי — ה-WHERE מוערך תחת נעילת-שורה,
      // בניגוד ל-read-then-write שאפשר לשתיהן לעבור את הבדיקה ולמכור-יתר.
      const applied = await tx.unitType.updateMany({
        where: { id: unit.id, soldUnits: { lt: unit.totalUnits } },
        data: { soldUnits: { increment: 1 } },
      });
      if (applied.count === 0) {
        // אין מלאי זמין (או מרוץ שנחסם) — מתעדים את הניסיון בלי למכור.
        await tx.inventoryEvent.create({
          data: {
            unitTypeId: unit.id,
            delta: 0,
            reason: "sold",
            leadId,
            actorName,
            note: "חריגה נמנעה: אין מלאי זמין בטיפוס זה",
          },
        });
        return;
      }
      await tx.inventoryEvent.create({
        data: {
          unitTypeId: unit.id,
          delta: -1,
          reason: "sold",
          leadId,
          actorName,
        },
      });
    });
  } else if (lead.unitTypeId && prevKind === "won" && nextKind !== "won") {
    await prisma.$transaction(async (tx) => {
      const unit = await tx.unitType.findUnique({
        where: { id: lead.unitTypeId! },
      });
      if (!unit || unit.soldUnits <= 0) return;
      await tx.unitType.update({
        where: { id: unit.id },
        data: { soldUnits: { decrement: 1 } },
      });
      await tx.inventoryEvent.create({
        data: {
          unitTypeId: unit.id,
          delta: 1,
          reason: "reverted",
          leadId,
          actorName,
          note: "ביטול עסקה — הדירה חזרה למלאי",
        },
      });
    });
  }

  // --- Client automations on status change ---------------------------------
  if (nextStatusId) {
    await fireAutomations(lead.clientId, "status_changed", leadId, nextStatusId);
  }
}

/** Fired when a new lead is created (intake or manual). */
export async function onLeadCreated(leadId: string): Promise<void> {
  const lead = await prisma.lead.findUnique({ where: { id: leadId } });
  if (!lead) return;
  // כל תופעות-הלוואי best-effort: כשל באוטומציה/התראה לעולם לא יפיל את קליטת
  // הליד (שכבר נשמר). אחרת אוטומציית "ליד חדש" שנכשלת מחזירה 500 וחוסמת את הטופס.
  await fireAutomations(lead.clientId, "lead_created", leadId, null).catch((e) =>
    console.error("[lead-automations]", e)
  );
  await sendNewLeadAlert(leadId).catch((e) => console.error("[lead-alert]", e));
  await sendLeadToMarketer(leadId).catch((e) => console.error("[lead-marketer-wa]", e));
  // שיגור החוצה למערכות חיצוניות (GHL / CRM אחר) — לא-חוסם.
  await forwardLeadOutbound(leadId).catch((e) => console.error("[lead-forward]", e));
  // 📞 שיחה נכנסת שלא נענתה → מענה אוטומטי "סליחה, נחזור אליך" (אם מופעל
  // בפרויקט). dedup לפי noAnswerReplyAt מונע כפילות מול הטריגר הידני.
  if (lead.kind === "call" && lead.callStatus === "לא נענתה") {
    const { maybeAutoReplyUnanswered } = await import("./leadAlerts");
    await maybeAutoReplyUnanswered(leadId).catch((e) => console.error("[no-answer-auto]", e));
  }
}

async function fireAutomations(
  clientId: string,
  trigger: "lead_created" | "status_changed",
  leadId: string,
  statusId: string | null
): Promise<void> {
  // טוענים קודם את הליד — צריך את הפרויקט שלו כדי לסנן אוטומציות פר-פרויקט.
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    include: {
      status: true,
      campaign: true,
      client: true,
      assignee: true,
      source: { select: { kind: true } },
    },
  });
  if (!lead) return;

  const automations = await prisma.automation.findMany({
    where: {
      clientId,
      trigger,
      active: true,
      ...(trigger === "status_changed" ? { statusId } : {}),
      // פר-פרויקט: אוטומציה כללית (projectId=null) או כזו של הפרויקט של הליד.
      OR: [{ projectId: null }, { projectId: lead.projectId }],
    },
  });
  if (automations.length === 0) return;

  const isCallLead = lead.source?.kind === "call";

  const vars = {
    name: lead.fullName ?? "",
    phone: lead.phone ?? "",
    email: lead.email ?? "",
    number: lead.number,
    status: lead.status?.name ?? "",
    campaign: lead.campaign?.name ?? lead.campaignLabel ?? "",
    client: lead.client.name,
    channel: lead.channel ?? "",
    assignee: lead.assignee?.name ?? "",
  };

  for (const auto of automations) {
    // סינון לפי סוג הליד (לאוטומציות "ליד חדש"): רק שיחות / רק טפסים / הכל.
    if (auto.leadKind === "call" && !isCallLead) continue;
    if (auto.leadKind === "form" && isCallLead) continue;

    // "assignee" — למטפל בליד; "lead" — ללקוח הפונה עצמו (מי שהתקשר/השאיר פרטים).
    const recipients =
      auto.recipientType === "lead"
        ? [auto.channel === "email" ? lead.email ?? "" : lead.phone ?? ""].filter(Boolean)
        : auto.recipientType === "assignee"
          ? lead.assignee
            ? [
                auto.channel === "email"
                  ? lead.assignee.email
                  : lead.assignee.phone ?? "",
              ].filter(Boolean)
            : []
          : await resolveRecipients(
              clientId,
              auto.recipientType,
              auto.customRecipients,
              auto.channel as Channel
            );
    const body = renderTemplate(auto.template, vars);
    for (const to of recipients) {
      // קירור: אם האוטומציה הזו כבר שלחה לאותו נמען בחלון — מדלגים (מתקשר חוזר).
      if (auto.cooldownHours && auto.cooldownHours > 0) {
        const recent = await prisma.message.findFirst({
          where: {
            automationId: auto.id,
            to,
            status: { in: ["sent", "pending"] },
            createdAt: { gte: new Date(Date.now() - auto.cooldownHours * 3600_000) },
          },
          select: { id: true },
        });
        if (recent) continue;
      }
      // שליחה best-effort: כשל בערוץ/מופע (למשל אין מופע וואטסאפ מחובר, או
      // Green API מחזיר שגיאה) לא יפיל את שאר האוטומציות ולא את קליטת הליד.
      try {
        await sendMessage({
          channel: auto.channel as Channel,
          to,
          subject: `עדכון ליד — ${lead.client.name}`,
          body,
          kind: "automation",
          clientId,
          leadId,
          // הקשר הפרויקט — כדי שהודעה ללקוח הפונה תצא ממופע הפרויקט (פרויקט → לקוח).
          projectId: lead.projectId,
          automationId: auto.id,
          mediaKey: auto.channel === "whatsapp" ? auto.mediaKey : null,
          mediaName: auto.channel === "whatsapp" ? auto.mediaName : null,
          // הודעה ללקוח הפונה עצמו — יוצאת מהמופע הייעודי (פרויקט → לקוח), לא מהסוכנות.
          viaClientWa: auto.recipientType === "lead",
        });
      } catch (e) {
        console.error("[automation-send]", auto.id, to, e);
      }
    }
  }
}

async function resolveRecipients(
  clientId: string,
  recipientType: string,
  customRecipients: string | null,
  channel: Channel
): Promise<string[]> {
  if (recipientType === "custom" && customRecipients) {
    try {
      const arr = JSON.parse(customRecipients);
      return Array.isArray(arr) ? arr.map(String).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  const users = await prisma.user.findMany({
    where: {
      clientId,
      active: true,
      ...(recipientType === "agents" ? { isAgent: true } : {}),
    },
  });
  return users
    .map((u) => (channel === "email" ? u.email : u.phone ?? ""))
    .filter(Boolean);
}
