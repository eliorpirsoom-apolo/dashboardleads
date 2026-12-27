/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// בדיקות דטרמיניסטיות לפרומפט בוט המכירות (ללא LLM, ללא DB):
//   npx tsx scripts/salesbot-prompt-test.ts
// מוודא מודעות לסוג-נכס (מגורים/מסחר) ואנטי-המצאה — שהבוט לא יניח "דירות"
// בפרויקט מסחרי ולא ימציא שם/מיקום שלא נמסרו לו.
// ---------------------------------------------------------------------------
import assert from "node:assert";
import {
  buildSalesBotSystemPrompt,
  buildOpenerExample,
  assetVocab,
  type SalesBotKnowledge,
} from "../src/lib/salesBot/prompt";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function k(extra: Partial<SalesBotKnowledge>): SalesBotKnowledge {
  return {
    projectName: "מונה",
    repName: "איציק",
    developerName: "ארזי הנגב",
    unitTypes: [],
    ...extra,
  };
}

console.log("assetVocab:");
check("ברירת מחדל (ריק) = מגורים עם דוגמאות", () => {
  const v = assetVocab("");
  assert.equal(v.unitWord, "דירה");
  assert.ok(v.fallbackExamples && v.fallbackExamples.includes("חדרים"));
});
check("מסחר = שטח מסחרי, בלי דוגמאות ברירת-מחדל", () => {
  const v = assetVocab("מסחר");
  assert.equal(v.unitWord, "שטח מסחרי");
  assert.equal(v.fallbackExamples, null);
  assert.ok(v.sizeLabel.includes('מ"ר'));
});
check("משרדים = משרד", () => {
  assert.equal(assetVocab("משרדים").unitWord, "משרד");
});

console.log("buildOpenerExample:");
check("מגורים ללא סוגי יחידות → דוגמאות דירות + 'איזו דירה'", () => {
  const o = buildOpenerExample(k({ assetType: "" }));
  assert.ok(o.includes("איזו דירה חיפשת"));
  assert.ok(o.includes("פנטהאוס"));
});
check("מסחר ללא סוגי יחידות → 'איזה שטח מסחרי', בלי דירות/פנטהאוס/סוגריים", () => {
  const o = buildOpenerExample(k({ assetType: "מסחר" }));
  assert.ok(o.includes("איזה שטח מסחרי חיפשת"));
  assert.ok(!o.includes("דירה"));
  assert.ok(!o.includes("פנטהאוס"));
  assert.ok(!o.includes("חדרים"));
  assert.ok(!o.includes("(")); // אין דוגמאות בסוגריים כשאין סוגי יחידות
});
check("מסחר עם סוגי יחידות → משתמש בהם, לא בדירות", () => {
  const o = buildOpenerExample(
    k({ assetType: "מסחר", unitTypes: [{ name: "חנות 50 מ\"ר", rooms: null }, { name: "שטח 120 מ\"ר", rooms: null }] })
  );
  assert.ok(o.includes("חנות 50"));
  assert.ok(!o.includes("פנטהאוס"));
});

console.log("buildSalesBotSystemPrompt:");
check("מסחר → תווית גודל במ\"ר, לא 'חדרים'", () => {
  const p = buildSalesBotSystemPrompt(k({ assetType: "מסחר" }));
  assert.ok(p.includes('מ"ר'));
  assert.ok(p.includes("סוג הנכס: מסחר"));
});
check("מגורים → תווית חדרים", () => {
  const p = buildSalesBotSystemPrompt(k({ assetType: "" }));
  assert.ok(p.includes("כמה חדרים"));
});
check("אנטי-המצאה: כלל נגד שם/מיקום שלא נמסרו", () => {
  const p = buildSalesBotSystemPrompt(k({ assetType: "מסחר" }));
  assert.ok(p.includes("אל תזכיר שם של פרויקט אחר"));
});
check("כלל ברזל: לעולם לא מחיר", () => {
  const p = buildSalesBotSystemPrompt(k({}));
  assert.ok(p.includes("לעולם אל תנקוב מחיר"));
});

console.log(`\nכל הבדיקות עברו (${passed}).`);
