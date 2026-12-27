"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/fetcher";
import { formatDateTime } from "@/lib/format";
import { Button, Card, Chip, Field, Input } from "@/components/ui";
import { useCollapse, CollapseBtn } from "@/components/settings/Collapse";

interface InboundRow {
  id: string;
  createdAt: string;
  phone: string | null;
  senderName: string | null;
  typeMessage: string | null;
  bodyPreview: string | null;
  instanceId: string | null;
  reason: string | null;
  stored: boolean;
}

// מיפוי מסלול העיבוד (reason) לתווית ברורה + צבע. מסביר למשתמש לאן כל הודעה
// נכנסת נותבה — בראש ובראשונה האם הגיעה לבוט (lead-chat) או נבלעה במסלול אחר.
const REASON_META: Record<string, { label: string; color: string }> = {
  "lead-chat": { label: "הגיע לליד (בוט רץ)", color: "#34d399" },
  "by-instance": { label: "שויך לפי מופע", color: "#38bdf8" },
  "task-agent": { label: "נתפס בסוכן משימות", color: "#fb923c" },
  "signed-quote": { label: "הצעה חתומה", color: "#a78bfa" },
  "meeting-summary": { label: "סיכום פגישה", color: "#a78bfa" },
  "group-agent": { label: "סוכן קבוצה", color: "#a78bfa" },
  "group-ignored": { label: "קבוצה (דולג)", color: "#94a3b8" },
  dedup: { label: "כפול (דולג)", color: "#fbbf24" },
  "no-client": { label: "לא זוהה לקוח/ליד", color: "#f87171" },
  "lead-chat-off": { label: "וואטסאפ-לידים כבוי", color: "#f87171" },
  empty: { label: "הודעה ריקה", color: "#94a3b8" },
  "not-supported": { label: "סוג לא נתמך", color: "#94a3b8" },
};

function reasonView(reason: string | null): { label: string; color: string } {
  if (!reason) return { label: "—", color: "#94a3b8" };
  return REASON_META[reason] ?? { label: reason, color: "#64748b" };
}

// אבחון קליטת וואטסאפ: רשומה לכל הודעה נכנסת עם המסלול שאליו נותבה. מאפשר
// לראות בדיוק מה קרה לכל הודעה (הגיעה לבוט? נבלעה בסוכן אחר? לא נקלטה כלל) —
// בלי תלות ב-Vercel Logs. סינון לפי מספר שולח לבדיקה ממוקדת.
export default function WhatsappInboundLogCard() {
  const [rows, setRows] = useState<InboundRow[]>([]);
  const [phone, setPhone] = useState("");
  const [collapsed, toggleCollapse] = useCollapse("wa-inbound-log");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (phoneArg?: string) => {
    setBusy(true);
    setError("");
    try {
      const p = new URLSearchParams();
      const ph = (phoneArg ?? phone).replace(/\D/g, "");
      if (ph) p.set("phone", ph);
      const d = await api<{ rows: InboundRow[] }>(`/api/admin-ops/wa-inbound-log?${p}`);
      setRows(d.rows);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }, [phone]);

  useEffect(() => {
    load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-800">אבחון קליטת וואטסאפ 📥</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            כל הודעה נכנסת והמסלול שאליו נותבה. ״הגיע לליד (בוט רץ)״ = הבוט טיפל.
            אם הודעה לא מופיעה כאן כלל — היא לא נקלטה מ-Green API.
          </p>
        </div>
        <div className="flex items-end gap-1">
          <div className="w-44">
            <Field label="סינון לפי מספר">
              <Input
                dir="ltr"
                placeholder="05x-xxxxxxx"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") load(); }}
              />
            </Field>
          </div>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => load()}>
            {busy ? "טוען…" : "רענון"}
          </Button>
          <CollapseBtn collapsed={collapsed} onClick={toggleCollapse} />
        </div>
      </div>

      {collapsed ? null : (<>
        {error ? <p className="mb-2 text-sm text-red-600">{error}</p> : null}

        {rows.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-600">
            {busy ? "טוען…" : "אין רשומות קליטה בטווח. שלחו הודעת וואטסאפ ולחצו רענון."}
          </p>
        ) : (
          <div className="flex flex-col divide-y divide-slate-200">
            {rows.map((r) => {
              const rv = reasonView(r.reason);
              return (
                <div key={r.id} className="flex flex-wrap items-center gap-2 px-1 py-2">
                  <Chip color={rv.color}>{rv.label}</Chip>
                  <span dir="ltr" className="text-xs font-medium text-slate-700">{r.phone ?? "—"}</span>
                  {r.senderName ? <span className="text-xs text-slate-400">{r.senderName}</span> : null}
                  {r.bodyPreview ? (
                    <span className="max-w-[320px] truncate text-xs text-slate-500">״{r.bodyPreview}״</span>
                  ) : null}
                  <span className="mr-auto text-[11px] text-slate-600">{formatDateTime(r.createdAt)}</span>
                </div>
              );
            })}
          </div>
        )}
      </>)}
    </Card>
  );
}
