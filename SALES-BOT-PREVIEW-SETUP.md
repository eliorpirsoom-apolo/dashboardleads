# בוט מכירות — הקמת Preview לגילוי סכמת InforU

_branch: `ai-sales-bot-17dmfd` · מטרה: לראות את מבנה ההודעה הנכנסת של InforU בלי תיעוד, בלי לגעת בפרודקשן._

## הרעיון

ה-endpoint `‏/api/webhooks/inforu` **מתעד כל הודעה נכנסת כפי שהיא** (raw) ל-Vercel Logs,
וגם מחזיר בתשובה את מה שזוהה. מפנים את ה-webhook של InforU לכתובת ה-Preview, שולחים
הודעת בדיקה, וקוראים מהלוג את שמות השדות האמיתיים. אז אני מחבר את הנרמול המלא.

---

## ⚠️ חשוב לפני שמפעילים Preview

בנייה ב-Vercel מריצה `prisma migrate deploy` — כלומר מיגרציות **0090 + 0091** יוחלו על
**מסד הנתונים שה-Preview מחובר אליו**. אם ה-Preview חולק את מסד הפרודקשן (Neon), יתווספו
שם שתי טבלאות חדשות (`ProjectSalesBot`, `LeadConversation`) ושתי עמודות. זה **תוספתי ובטוח**
(הפיצ'ר כבוי, אין שינוי בטבלאות קיימות), אבל כדאי לדעת. אם מוגדר DB נפרד ל-Preview — זה
ישפיע רק עליו.

> לאישורך: להמשיך עם Preview בידיעה שהמיגרציות התוספתיות יוחלו על ה-DB של ה-Preview.

---

## שלבים

### 1. למצוא את כתובת ה-Preview
ב-Vercel → הפרויקט `dashboard-leads` → **Deployments** → הדיפלוי של ה-branch
`ai-sales-bot-17dmfd` → **Visit** / כתובת ה-Preview (משהו כמו
`https://dashboard-leads-git-ai-sales-bot-...vercel.app`).

כתובת ה-webhook שלנו תהיה:
```
<preview-url>/api/webhooks/inforu
```

### 2. בדיקה ידנית מהירה (לא חובה, מומלץ)
מהמחשב שלך, כדי לוודא שהכתובת חיה:
```bash
curl -X POST "<preview-url>/api/webhooks/inforu" \
  -H "Content-Type: application/json" \
  --data '{"From":"0501234567","Text":"בדיקה"}'
```
תשובה תקינה: `{"ok":true,"recognized":{"fromPhone":"0501234567","text":"בדיקה",...}}`.

### 3. להפנות את InforU לכתובת
ב-InforU (ארזי הנגב) → אזור ה-Webhook/Callback להודעות נכנסות → להדביק את
`<preview-url>/api/webhooks/inforu` ולשמור.

### 4. לשלוח הודעת בדיקה
לשלוח הודעת וואטסאפ אמיתית אחת למספר העסקי (053-7038703), או להשתמש בכלי הבדיקה של InforU.

### 5. לקרוא את הסכמה
ב-Vercel → הפרויקט → **Logs** (Runtime Logs של דיפלוי ה-Preview) → לחפש:
```
[inforu:inbound:raw]
```
השורה הזו מכילה את ה-payload המדויק של InforU. **להעתיק אותה לצ'אט** — ואני מחבר את
הנרמול המלא (וזיהוי הליד לפי מספר) תוך דקות.

---

## מה זה *לא* עושה בשלב הזה
- לא שולח שום הודעה.
- לא כותב למסד (רק לוג).
- לא מדליק את הבוט (כבוי/יבש כברירת מחדל).

## אחרי שהסכמה ידועה
מחברים: זיהוי ליד לפי `fromPhone` → `runDryTurn` → `generateBotReply` (צריך
`OPENAI_API_KEY` ב-env של Vercel) → תיעוד השיחה. הכול יבש עד שתאשר הפעלה אמיתית על מונה.
