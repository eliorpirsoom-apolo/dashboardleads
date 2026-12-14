"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/fetcher";
import { Button, Field, Input } from "@/components/ui";
import { useCollapse, CollapseBtn } from "@/components/settings/Collapse";

interface Instance {
  idInstance: string;
  status: string;
  label: string | null;
  phone: string | null;
  lastError: string | null;
  expiresOn: string | null;
  updatedAt: string;
}
interface Data {
  connected: boolean;
  instance: Instance | null;
}

export default function ClientWhatsappCard() {
  const [collapsed, toggle] = useCollapse("client-wa");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const [idInstance, setIdInstance] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<Data>("/api/app/whatsapp"));
      setErr("");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function connect() {
    setErr("");
    setMsg("");
    if (!idInstance.trim() || !apiToken.trim()) return setErr("יש להזין idInstance ו-apiToken מחשבון Green API");
    setBusy(true);
    try {
      await api("/api/app/whatsapp", {
        method: "POST",
        json: { idInstance: idInstance.trim(), apiToken: apiToken.trim(), label: label.trim() || null },
      });
      setMsg("הוואטסאפ חובר בהצלחה ✓");
      setApiToken("");
      setIdInstance("");
      setLabel("");
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!confirm("לנתק את חיבור הוואטסאפ? ההודעות דרך המספר הזה ייפסקו.")) return;
    setBusy(true);
    setErr("");
    try {
      await api("/api/app/whatsapp", { method: "DELETE" });
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const inst = data?.instance;

  return (
    <div className="rounded-2xl border-2 border-emerald-300/60 bg-emerald-50/30 p-4">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <h2 className="text-base font-bold text-slate-800">וואטסאפ של העסק שלך</h2>
          {collapsed ? null : (
            <p className="mt-0.5 text-xs text-slate-500">
              חברו את מספר הוואטסאפ של העסק פעם אחת, והמערכת תשתמש בו לכל התקשורת שלכם — הודעות ללידים,
              תזכורות ועוד. החיבור דרך חשבון Green API שלכם.
            </p>
          )}
        </div>
        <CollapseBtn collapsed={collapsed} onClick={toggle} />
      </div>

      {collapsed ? null : loading ? (
        <p className="py-6 text-center text-sm text-slate-500">טוען…</p>
      ) : data?.connected && inst ? (
        <div className="mt-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm">
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">מחובר ✓</span>
            <span className="text-slate-700">מופע {inst.idInstance}</span>
            {inst.label ? <span className="text-slate-400">· {inst.label}</span> : null}
            {inst.expiresOn ? <span className="text-xs text-slate-400">תוקף מנוי {inst.expiresOn}</span> : null}
            <div className="mr-auto">
              <Button type="button" variant="ghost" size="sm" onClick={disconnect} disabled={busy}>
                ניתוק
              </Button>
            </div>
          </div>
          {inst.lastError ? <p className="text-xs text-amber-600">שים לב: {inst.lastError}</p> : null}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          <div className="rounded-lg bg-white/70 px-3 py-2 text-xs text-slate-600">
            איפה מוצאים את הפרטים? נכנסים לחשבון <span className="font-bold">Green API</span> שלכם ← בוחרים את המופע ←
            מעתיקים את <span dir="ltr" className="font-mono">idInstance</span> ואת{" "}
            <span dir="ltr" className="font-mono">apiTokenInstance</span> ← מדביקים כאן.
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="w-44">
              <Field label="idInstance">
                <Input value={idInstance} onChange={(e) => setIdInstance(e.target.value)} placeholder="710..." dir="ltr" />
              </Field>
            </div>
            <div className="min-w-[200px] flex-1">
              <Field label="apiToken">
                <Input value={apiToken} onChange={(e) => setApiToken(e.target.value)} placeholder="הטוקן מחשבון Green API" dir="ltr" autoComplete="off" />
              </Field>
            </div>
            <div className="w-36">
              <Field label="כינוי (אופציונלי)">
                <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="למשל: הנייד של העסק" />
              </Field>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" onClick={connect} disabled={busy}>{busy ? "מחבר…" : "חיבור וואטסאפ"}</Button>
            {msg ? <span className="text-xs text-emerald-600">{msg}</span> : null}
          </div>
        </div>
      )}

      {err ? <p className="mt-2 text-sm text-red-600">{err}</p> : null}
    </div>
  );
}
