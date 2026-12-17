/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// בדיקות דטרמיניסטיות למנוע בוט המכירות (ללא LLM, ללא DB, ללא רשת):
//   npx tsx scripts/salesbot-engine-test.ts
// בודק סיווג הודעות, חילוץ סלוטים ומכונת-המצבים.
// ---------------------------------------------------------------------------
import assert from "node:assert";
import {
  classifyIncoming,
  extractSlots,
  countFilledSlots,
  nextState,
  runDryTurn,
  MEETING_READY_THRESHOLD,
  type Slots,
} from "../src/lib/salesBot/engine";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("classifyIncoming:");
check("מזהה הסרה", () => {
  assert.equal(classifyIncoming("הסר").optOut, true);
  assert.equal(classifyIncoming("תפסיק בבקשה").optOut, true);
  assert.equal(classifyIncoming("STOP").optOut, true);
});
check("לא מסמן הסרה בטקסט רגיל", () => {
  assert.equal(classifyIncoming("מחפש דירת 4 חדרים").optOut, false);
});
check("מזהה בקשת נציג אנושי", () => {
  assert.equal(classifyIncoming("אפשר לדבר עם נציג?").wantsHuman, true);
  assert.equal(classifyIncoming("אני רוצה בן אדם אמיתי").wantsHuman, true);
});

console.log("extractSlots:");
check("חדרים", () => {
  assert.equal(extractSlots("מחפש 4 חדרים").rooms, "4");
  assert.equal(extractSlots("3.5 חד'").rooms, "3.5");
});
check("מטרה — מגורים/השקעה", () => {
  assert.equal(extractSlots("זה למגורים").goal, "מגורים");
  assert.equal(extractSlots("מחפש להשקעה").goal, "השקעה");
});
check("לא דורס ערך קיים", () => {
  const prev: Slots = { rooms: "5" };
  assert.equal(extractSlots("מחפש 3 חדרים", prev).rooms, "5");
});
check("נכס למכירה", () => {
  assert.equal(extractSlots("יש לי דירה שצריך למכור קודם").propertyToSell, "כן");
  assert.equal(extractSlots("אין לי מה למכור").propertyToSell, "לא");
});
check("בשלות", () => {
  assert.equal(extractSlots("אני מחפש עכשיו, דחוף").maturity, "מחפש עכשיו");
  assert.equal(extractSlots("רק מתעניין כללי").maturity, "מתעניין כללי");
});

console.log("countFilledSlots + nextState:");
check("ספירת סלוטים", () => {
  assert.equal(countFilledSlots({ rooms: "4", goal: "מגורים" }), 2);
  assert.equal(countFilledSlots({ rooms: "", goal: "מגורים" }), 1);
});
check("הסרה גוברת על הכול", () => {
  assert.equal(nextState("qualifying", { rooms: "4", goal: "מגורים", area: "מרכז" }, { optOut: true, wantsHuman: false }), "opted_out");
});
check("בקשת נציג → handoff", () => {
  assert.equal(nextState("qualifying", {}, { optOut: false, wantsHuman: true }), "handed_off");
});
check("מספיק סלוטים → הצעת פגישה", () => {
  const full: Slots = { rooms: "4", goal: "מגורים", area: "מרכז" };
  assert.equal(countFilledSlots(full), MEETING_READY_THRESHOLD);
  assert.equal(nextState("qualifying", full, { optOut: false, wantsHuman: false }), "meeting_offered");
});
check("מעט סלוטים → ממשיך לברר", () => {
  assert.equal(nextState("new", { rooms: "4" }, { optOut: false, wantsHuman: false }), "qualifying");
});
check("מצב סופי opted_out לא ממשיך", () => {
  assert.equal(nextState("opted_out", { rooms: "4", goal: "מגורים", area: "מרכז" }, { optOut: false, wantsHuman: false }), "opted_out");
});

console.log("runDryTurn:");
check("הסרה → לא שולחים", () => {
  const r = runDryTurn({ state: "qualifying", slots: {}, incoming: "הסר" });
  assert.equal(r.state, "opted_out");
  assert.equal(r.shouldReply, false);
  assert.equal(r.replyIntent, "none");
});
check("איסוף → כוונת בירור", () => {
  const r = runDryTurn({ state: "new", slots: {}, incoming: "מחפש 4 חדרים למגורים" });
  assert.equal(r.replyIntent, "qualify");
  assert.equal(r.shouldReply, true);
  assert.equal(r.slots.rooms, "4");
  assert.equal(r.slots.goal, "מגורים");
});
check("הצטברות סלוטים חוצה סף → הצעת פגישה", () => {
  const r = runDryTurn({ state: "qualifying", slots: { rooms: "4", goal: "מגורים" }, incoming: "באזור המרכז, מחפש עכשיו" });
  assert.equal(r.replyIntent, "offer_meeting");
  assert.equal(r.state, "meeting_offered");
});

console.log(`\nכל הבדיקות עברו (${passed}).`);
