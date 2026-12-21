// ---------------------------------------------------------------------------
// עטיפת ה-LLM היחידה של בוט המכירות. רצה על Vercel (צריך OPENAI_API_KEY ורשת).
// מופרדת מ-engine.ts כדי שהמנוע יישאר טהור ובדיק בלי LLM.
// הקורא אחראי להחליט אם לשלוח בפועל — במצב יבש (dryRun) לא שולחים.
// ---------------------------------------------------------------------------

import { aiChat, type ChatTurn } from "@/lib/ai";
import { buildSalesBotSystemPrompt, type SalesBotKnowledge } from "./prompt";
import { type DryTurnResult } from "./engine";

// מקבלת ידע פרויקט, היסטוריית שיחה וכוונת התשובה, ומחזירה טקסט לתצוגה.
export async function generateBotReply(opts: {
  knowledge: SalesBotKnowledge;
  history: ChatTurn[];
  replyIntent: DryTurnResult["replyIntent"];
}): Promise<string> {
  const system = buildSalesBotSystemPrompt(opts.knowledge);
  const intentHint =
    opts.replyIntent === "offer_meeting"
      ? "\n\n[הנחיה לתור הנוכחי: נאסף מספיק מידע — הצע בעדינות לקבוע פגישה קצרה עם נציג.]"
      : opts.replyIntent === "handoff"
        ? "\n\n[הנחיה לתור הנוכחי: הלקוח ביקש אדם/יצא מהתחום — הודע שתעביר לנציג, בלי להמשיך לתחקר.]"
        : "\n\n[הנחיה לתור הנוכחי: המשך לברר צורך — שאלה אחת קצרה בלבד.]";
  return aiChat({
    system: system + intentHint,
    messages: opts.history,
    temperature: 0.5,
    maxTokens: 300,
  });
}
