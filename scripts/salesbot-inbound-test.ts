/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// בדיקות לפרסר ההודעות הנכנסות (ללא רשת/DB):
//   npx tsx scripts/salesbot-inbound-test.ts
// מוודא שהנרמול תופס שדות ממגוון צורות payload אפשריות של InforU.
// ---------------------------------------------------------------------------
import assert from "node:assert";
import { parseInboundPayload, normalizePhone } from "../src/lib/salesBot/inbound";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("parseInboundPayload:");
check("payload שטוח עם from/text", () => {
  const n = parseInboundPayload({ From: "0501234567", To: "0537038703", Text: "שלום", Id: "m1" });
  assert.equal(n.fromPhone, "0501234567");
  assert.equal(n.toPhone, "0537038703");
  assert.equal(n.text, "שלום");
  assert.equal(n.messageId, "m1");
});
check("payload מקונן (Data)", () => {
  const n = parseInboundPayload({ Data: { Sender: "0509999999", Message: "מעוניין", Channel: "whatsapp" } });
  assert.equal(n.fromPhone, "0509999999");
  assert.equal(n.text, "מעוניין");
  assert.equal(n.channel, "whatsapp");
});
check("שמות חלופיים (msisdn/body)", () => {
  const n = parseInboundPayload({ msisdn: "972501112222", body: "היי", timestamp: "2026-12-20T10:00:00Z" });
  assert.equal(n.fromPhone, "972501112222");
  assert.equal(n.text, "היי");
  assert.equal(n.timestamp, "2026-12-20T10:00:00Z");
});
check("גוף לא מוכר → nullים + raw נשמר", () => {
  const raw = { somethingWeird: 1 };
  const n = parseInboundPayload(raw);
  assert.equal(n.fromPhone, null);
  assert.equal(n.text, null);
  assert.deepEqual(n.raw, raw);
});
check("לא זורק על קלט לא-אובייקט", () => {
  const n = parseInboundPayload("plain text");
  assert.equal(n.text, null);
  assert.equal(n.raw, "plain text");
});

console.log("normalizePhone:");
check("972 → 0 מוביל", () => {
  assert.equal(normalizePhone("+972-50-123-4567"), "0501234567");
  assert.equal(normalizePhone("0501234567"), "0501234567");
  assert.equal(normalizePhone(null), null);
});

console.log(`\nכל הבדיקות עברו (${passed}).`);
