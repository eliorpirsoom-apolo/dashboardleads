/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// מדפיס דוגמת system prompt של בוט המכירות עבור פרויקט לדוגמה (מונה),
// כדי לראות את הפרסונה והכללים בלי LLM / DB:
//   npx tsx scripts/salesbot-sample-prompt.ts
// ---------------------------------------------------------------------------
import { buildSalesBotSystemPrompt, buildOpenerExample, type SalesBotKnowledge } from "../src/lib/salesBot/prompt";

const sample: SalesBotKnowledge = {
  projectName: "מונה",
  repName: "איציק",
  developerName: "ארזי הנגב",
  overview: "פרויקט בוטיק יוקרתי במיקום מרכזי, בנייה איכותית ומפרט גבוה.",
  advantages: "קרבה לתחבורה, מרחבים ירוקים, מפרט עשיר, אדריכלות ייחודית.",
  audienceFocus: "משפרי דיור ומשקיעים המחפשים נכס איכותי לטווח ארוך.",
  apartmentsCount: 48,
  balconySqm: 14,
  occupancy: "אכלוס משוער בעוד כשנתיים",
  area: "מרכז העיר",
  parking: 2,
  unitTypes: [
    { name: "4 חדרים", rooms: 4 },
    { name: "5 חדרים", rooms: 5 },
    { name: "פנטהאוס", rooms: 6 },
    { name: "דירת גן", rooms: 5 },
  ],
  systemPromptExtra: "לציין שיש לובי מעוצב וחדר כושר בבניין.",
};

console.log("=== הודעת פתיחה לדוגמה (טיוטת תבנית מטא) ===\n");
console.log(buildOpenerExample(sample));
console.log("\n\n=== SYSTEM PROMPT מלא ===\n");
console.log(buildSalesBotSystemPrompt(sample));
