/* eslint-disable no-console */
// ---------------------------------------------------------------------------
// בדיקות למעקות השליחה ולמתאם ה-InforU (ללא רשת/DB):
//   npx tsx scripts/salesbot-guards-test.ts
// ---------------------------------------------------------------------------
import assert from "node:assert";
import {
  israelHour,
  withinQuietWindow,
  outboundInLast24h,
  evaluateSendGuards,
} from "../src/lib/salesBot/guards";
import { inforuBasicAuth, inforuConfigured, metaConfigured, sendBotMessage } from "../src/lib/salesBot/send";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("israelHour (Asia/Jerusalem):");
check("חורף UTC+2", () => {
  // 20 בדצמבר 06:30 UTC → 08:30 בישראל
  assert.equal(israelHour(new Date("2026-12-20T06:30:00Z")), 8);
});
check("קיץ UTC+3 (DST)", () => {
  // 20 ביולי 06:30 UTC → 09:30 בישראל
  assert.equal(israelHour(new Date("2026-07-20T06:30:00Z")), 9);
});

console.log("withinQuietWindow:");
check("בתוך חלון 8-21", () => {
  assert.equal(withinQuietWindow(8, 21, new Date("2026-12-20T10:00:00Z")), true); // 12:00 ישראל
});
check("לפני החלון", () => {
  assert.equal(withinQuietWindow(8, 21, new Date("2026-12-20T05:00:00Z")), false); // 07:00 ישראל
});
check("אחרי החלון", () => {
  assert.equal(withinQuietWindow(8, 21, new Date("2026-12-20T20:00:00Z")), false); // 22:00 ישראל
});
check("חלון מלא start==end", () => {
  assert.equal(withinQuietWindow(0, 0, new Date("2026-12-20T02:00:00Z")), true);
});

console.log("outboundInLast24h:");
check("סופר רק bot+sent בחלון", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const t = [
    { role: "lead", at: "2026-12-20T11:00:00Z" },
    { role: "bot", sent: true, at: "2026-12-20T11:30:00Z" },
    { role: "bot", sent: false, at: "2026-12-20T11:40:00Z" }, // לא נשלח
    { role: "bot", sent: true, at: "2026-12-18T11:30:00Z" }, // ישן מ-24ש
  ];
  assert.equal(outboundInLast24h(t, now), 1);
});

console.log("evaluateSendGuards:");
const okTime = new Date("2026-12-20T10:00:00Z"); // 12:00 ישראל — בתוך החלון
check("מותר כשהכול תקין", () => {
  const d = evaluateSendGuards({ now: okTime, startHour: 8, endHour: 21, messageCount: 3, maxPerConversation: 20, transcript: [], maxPerDay: 6 });
  assert.equal(d.allowed, true);
});
check("חסום שעות שקט", () => {
  const d = evaluateSendGuards({ now: new Date("2026-12-20T20:00:00Z"), startHour: 8, endHour: 21, messageCount: 3, maxPerConversation: 20, transcript: [], maxPerDay: 6 });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, "quiet_hours");
});
check("חסום תקרת שיחה", () => {
  const d = evaluateSendGuards({ now: okTime, startHour: 8, endHour: 21, messageCount: 20, maxPerConversation: 20, transcript: [], maxPerDay: 6 });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, "conversation_cap");
});
check("חסום תקרה יומית", () => {
  const sent = Array.from({ length: 6 }, () => ({ role: "bot", sent: true, at: "2026-12-20T09:00:00Z" }));
  const d = evaluateSendGuards({ now: okTime, startHour: 8, endHour: 21, messageCount: 3, maxPerConversation: 20, transcript: sent, maxPerDay: 6 });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, "daily_cap");
});

console.log("send config (inforuBasicAuth):");
check("לא מוגדר כברירת מחדל", () => {
  delete process.env.INFORU_BASIC;
  delete process.env.INFORU_USER;
  delete process.env.INFORU_TOKEN;
  assert.equal(inforuConfigured(), false);
  assert.equal(inforuBasicAuth(), null);
});
check("base64 מ-USER:TOKEN", () => {
  delete process.env.INFORU_BASIC;
  process.env.INFORU_USER = "576113";
  process.env.INFORU_TOKEN = "abc";
  assert.equal(inforuBasicAuth(), Buffer.from("576113:abc").toString("base64"));
  assert.equal(inforuConfigured(), true);
});
check("INFORU_BASIC גובר", () => {
  process.env.INFORU_BASIC = "PRESET";
  assert.equal(inforuBasicAuth(), "PRESET");
});

async function acheck(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

(async () => {
  console.log("sendBotMessage dispatcher (ללא רשת/DB):");
  await acheck("ללא to/text → missing_to_or_text", async () => {
    const r = await sendBotMessage({ channel: "greenapi", projectId: "p1", to: "", text: "" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "missing_to_or_text");
  });
  await acheck("meta לא מוגדר → meta_not_configured", async () => {
    delete process.env.WHATSAPP_CLOUD_TOKEN;
    delete process.env.WHATSAPP_CLOUD_PHONE_ID;
    const r = await sendBotMessage({ channel: "meta", projectId: "p1", to: "0501234567", text: "hi" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "meta_not_configured");
  });
  await acheck("inforu לא מוגדר → inforu_not_configured", async () => {
    delete process.env.INFORU_BASIC;
    delete process.env.INFORU_USER;
    delete process.env.INFORU_TOKEN;
    const r = await sendBotMessage({ channel: "inforu", projectId: "p1", to: "0501234567", text: "hi" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "inforu_not_configured");
  });
  await acheck("ערוץ לא מוכר → unknown_channel", async () => {
    const r = await sendBotMessage({ channel: "sms", projectId: "p1", to: "0501234567", text: "hi" });
    assert.equal(r.ok, false);
    assert.equal(r.error, "unknown_channel_sms");
  });
  await acheck("metaConfigured משקף env", async () => {
    delete process.env.WHATSAPP_CLOUD_TOKEN;
    delete process.env.WHATSAPP_CLOUD_PHONE_ID;
    assert.equal(metaConfigured(), false);
    process.env.WHATSAPP_CLOUD_TOKEN = "t";
    process.env.WHATSAPP_CLOUD_PHONE_ID = "123";
    assert.equal(metaConfigured(), true);
  });

  console.log(`\nכל הבדיקות עברו (${passed}).`);
})();
