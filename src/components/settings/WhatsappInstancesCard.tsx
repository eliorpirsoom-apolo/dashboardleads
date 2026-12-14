"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/fetcher";
import { Button, Field, Input, Select } from "@/components/ui";
import { useCollapse, CollapseBtn } from "@/components/settings/Collapse";

interface Instance {
  id: string;
  scope: string; // "client" | "project"
  clientId: string | null;
  projectId: string | null;
  idInstance: string;
  status: string;
  label: string | null;
  phone: string | null;
  lastError: string | null;
  expiresOn: string | null;
  updatedAt: string;
  name: string | null;
}
interface Ref {
  id: string;
  name: string;
}
interface Proj {
  id: string;
  name: string;
  clientName: string | null;
}
interface Data {
  instances: Instance[];
  agency: { configured: boolean; idInstance: string | null };
  clients: Ref[];
  projects: Proj[];
}

export default function WhatsappInstancesCard() {
  const [collapsed, toggle] = useCollapse("wa-instances");
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  // טופס חיבור
  const [scope, setScope] = useState<"client" | "project">("client");
  const [clientId, setClientId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [idInstance, setIdInstance] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<Data>("/api/admin-ops/wa-instances");
      setData(d);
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

  const projectLabel = useMemo(() => {
    const p = data?.projects.find((x) => x.id === projectId);
    return p ? `${p.name}${p.clientName ? ` · ${p.clientName}` : ""}` : "";
  }, [data, projectId]);

  async function connect() {
    setErr("");
    setMsg("");
    if (!idInstance.trim() || !apiToken.trim()) return setErr("יש להזין idInstance ו-apiToken");
    if (scope === "client" && !clientId) return setErr("יש לבחור לקוח");
    if (scope === "project" && !projectId) return setErr("יש לבחור פרויקט");
    setBusy(true);
    try {
      await api("/api/admin-ops/wa-instances", {
        method: "POST",
        json: {
          scope,
          clientId: scope === "client" ? clientId : undefined,
          projectId: scope === "project" ? projectId : undefined,
          idInstance: idInstance.trim(),
          apiToken: apiToken.trim(),
          label: label.trim() || null,
        },
      });
      setMsg("המופע חובר בהצלחה ✓");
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

  async function disconnect(inst: Instance) {
    if (!confirm(`לנתק את המופע של ${inst.name || inst.scope}? הודעות ברמה הזו יפסיקו לצאת מהמספר הזה.`)) return;
    setBusy(true);
    setErr("");
    try {
      const sp = inst.clientId ? `clientId=${inst.clientId}` : `projectId=${inst.projectId}`;
      await api(`/api/admin-ops/wa-instances?${sp}`, { method: "DELETE" });
      await load();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <h3 className="text-sm font-bold text-slate-800">חיבורי וואטסאפ (מופעי Green API)</h3>
          {collapsed ? null : (
            <p className="mt-0.5 text-xs text-slate-500">
              מחברים טוקן Green API לרמה (לקוח או פרויקט), והמערכת משתמשת בו אוטומטית לכל שליחה וקבלה באותה רמה —
              קדימות: פרויקט ← לקוח ← מספר הסוכנות.
            </p>
          )}
        </div>
        <CollapseBtn collapsed={collapsed} onClick={toggle} />
      </div>

      {collapsed ? null : loading ? (
        <p className="py-6 text-center text-sm text-slate-500">טוען…</p>
      ) : (
        <div className="mt-3 flex flex-col gap-4">
          {/* מספר הסוכנות (ברירת מחדל) */}
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            מספר הסוכנות (ברירת מחדל):{" "}
            {data?.agency.configured ? (
              <span className="font-bold text-emerald-700">{data.agency.idInstance} · מחובר</span>
            ) : (
              <span className="font-bold text-slate-400">לא מוגדר</span>
            )}
            <span className="block text-[11px] text-slate-400">משמש להתראות הסוכנות ולכל רמה שאין בה מופע ייעודי (לא להודעות ללידים).</span>
          </div>

          {/* רשימת המופעים */}
          {data && data.instances.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {data.instances.map((inst) => (
                <div key={inst.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs">
                  <span className={`rounded-full px-2 py-0.5 font-medium ${inst.scope === "project" ? "bg-indigo-50 text-indigo-700" : "bg-sky-50 text-sky-700"}`}>
                    {inst.scope === "project" ? "פרויקט" : "לקוח"}
                  </span>
                  <span className="font-bold text-slate-800">{inst.name || "—"}</span>
                  <span className="text-slate-400">מופע {inst.idInstance}</span>
                  {inst.label ? <span className="text-slate-400">· {inst.label}</span> : null}
                  <span className={`rounded px-1.5 py-0.5 ${inst.status === "connected" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                    {inst.status === "connected" ? "מחובר" : inst.status}
                  </span>
                  {inst.expiresOn ? <span className="text-slate-400">תוקף {inst.expiresOn}</span> : null}
                  <div className="mr-auto">
                    <Button type="button" variant="ghost" size="sm" onClick={() => disconnect(inst)} disabled={busy}>
                      ניתוק
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-xs text-slate-400">
              עדיין לא חוברו מופעים ייעודיים — הכול רץ דרך מספר הסוכנות.
            </p>
          )}

          {/* טופס חיבור */}
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="mb-2 text-xs font-bold text-slate-700">חיבור מופע חדש</p>
            <div className="flex flex-wrap gap-2">
              <div className="w-28">
                <Field label="רמה">
                  <Select value={scope} onChange={(e) => setScope(e.target.value as "client" | "project")}>
                    <option value="client">לקוח</option>
                    <option value="project">פרויקט</option>
                  </Select>
                </Field>
              </div>
              <div className="min-w-[180px] flex-1">
                {scope === "client" ? (
                  <Field label="לקוח">
                    <Select value={clientId} onChange={(e) => setClientId(e.target.value)}>
                      <option value="">— בחר לקוח —</option>
                      {data?.clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </Select>
                  </Field>
                ) : (
                  <Field label="פרויקט">
                    <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} title={projectLabel}>
                      <option value="">— בחר פרויקט —</option>
                      {data?.projects.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}{p.clientName ? ` · ${p.clientName}` : ""}</option>
                      ))}
                    </Select>
                  </Field>
                )}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <div className="w-40">
                <Field label="idInstance">
                  <Input value={idInstance} onChange={(e) => setIdInstance(e.target.value)} placeholder="710..." dir="ltr" />
                </Field>
              </div>
              <div className="min-w-[200px] flex-1">
                <Field label="apiToken">
                  <Input value={apiToken} onChange={(e) => setApiToken(e.target.value)} placeholder="הטוקן של המופע" dir="ltr" autoComplete="off" />
                </Field>
              </div>
              <div className="w-36">
                <Field label="כינוי (אופציונלי)">
                  <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="למשל: מספר ראשי" />
                </Field>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2">
              <Button type="button" onClick={connect} disabled={busy}>{busy ? "מחבר…" : "חיבור מופע"}</Button>
              {msg ? <span className="text-xs text-emerald-600">{msg}</span> : null}
            </div>
          </div>

          {err ? <p className="text-sm text-red-600">{err}</p> : null}
        </div>
      )}
    </div>
  );
}
