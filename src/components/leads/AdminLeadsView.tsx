"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/fetcher";
import { formatDateTime } from "@/lib/format";
import { channelLabel, CHANNELS } from "@/lib/defaults";
import { Button, Field, Input, Select } from "@/components/ui";
import LeadDrawer from "./LeadDrawer";
import type { StatusOpt, UserOpt } from "./LeadsView";

// תצוגת-על של כל הלידים מכל הלקוחות (רמת המשרד) — כמו הטבלה הראשית בליד מנג׳ר.
// קריאה/טריאז' חוצה-לקוחות: סינון, חיפוש, עמודת לקוח, וייצוא. לחיצה על ליד
// פותחת את מגירת הליד המלאה (עריכה), עם הסטטוסים/משתמשים של הלקוח של אותו ליד.

interface AdminLeadRow {
  id: string;
  number: number;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  channel: string | null;
  kind: string;
  receivedAt: string;
  status: StatusOpt | null;
  client: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
}

interface ClientOpt {
  id: string;
  name: string;
}

// מטמון סטטוסים/משתמשים פר-לקוח — נטען עצלן כשפותחים ליד של אותו לקוח.
type ClientMeta = { statuses: StatusOpt[]; users: UserOpt[] };

export default function AdminLeadsView() {
  const [rows, setRows] = useState<AdminLeadRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 30;

  const [clients, setClients] = useState<ClientOpt[]>([]);
  const [clientId, setClientId] = useState("all");
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState("");
  const [systemKind, setSystemKind] = useState("");
  const [kind, setKind] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  // מגירת ליד + מטמון מטא-לקוח.
  const [openLead, setOpenLead] = useState<{ id: string; clientId: string | null } | null>(null);
  const [meta, setMeta] = useState<ClientMeta | null>(null);
  const metaCache = useRef<Record<string, ClientMeta>>({});

  // רשימת הלקוחות לבורר הסינון.
  useEffect(() => {
    api<{ clients: ClientOpt[] }>("/api/clients")
      .then((d) => setClients(d.clients.map((c) => ({ id: c.id, name: c.name }))))
      .catch(() => {});
  }, []);

  function buildParams(forExport = false): URLSearchParams {
    const p = new URLSearchParams({ clientId, page: String(forExport ? 1 : page), pageSize: String(forExport ? 2000 : pageSize) });
    if (q.trim()) p.set("q", q.trim());
    if (channel) p.set("channel", channel);
    if (systemKind) p.set("systemKind", systemKind);
    if (kind) p.set("kind", kind);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    return p;
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const p = new URLSearchParams({ clientId, page: String(page), pageSize: String(pageSize) });
      if (q.trim()) p.set("q", q.trim());
      if (channel) p.set("channel", channel);
      if (systemKind) p.set("systemKind", systemKind);
      if (kind) p.set("kind", kind);
      if (from) p.set("from", from);
      if (to) p.set("to", to);
      const d = await api<{ rows: AdminLeadRow[]; total: number }>(`/api/leads?${p}`);
      setRows(d.rows);
      setTotal(d.total);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [clientId, page, q, channel, systemKind, kind, from, to]);

  useEffect(() => {
    load();
  }, [load]);

  // איפוס עמוד כששינוי סינון (חוץ מעמוד עצמו).
  useEffect(() => {
    setPage(1);
  }, [clientId, q, channel, systemKind, kind, from, to]);

  // פתיחת מגירת ליד — טוען (ומטמן) סטטוסים/משתמשים של הלקוח של הליד.
  async function openLeadRow(row: AdminLeadRow) {
    const cid = row.client?.id ?? null;
    setOpenLead({ id: row.id, clientId: cid });
    if (!cid) {
      setMeta({ statuses: [], users: [] });
      return;
    }
    if (metaCache.current[cid]) {
      setMeta(metaCache.current[cid]);
      return;
    }
    setMeta(null);
    try {
      const [s, u] = await Promise.all([
        api<{ statuses: StatusOpt[] }>(`/api/statuses?clientId=${cid}`),
        api<{ users: UserOpt[] }>(`/api/client-users?clientId=${cid}`),
      ]);
      const m: ClientMeta = { statuses: s.statuses, users: u.users };
      metaCache.current[cid] = m;
      setMeta(m);
    } catch {
      setMeta({ statuses: [], users: [] });
    }
  }

  // ייצוא CSV של התוצאות המסוננות (עד 2000). BOM לאקסל עברי.
  async function exportCsv() {
    setExporting(true);
    try {
      const d = await api<{ rows: AdminLeadRow[] }>(`/api/leads?${buildParams(true)}`);
      const head = ["תאריך", "מס' ליד", "שם", "טלפון", "אימייל", "לקוח", "פרויקט", "סטטוס", "ערוץ", "נציג"];
      const esc = (v: string) => `"${(v || "").replace(/"/g, '""')}"`;
      const lines = d.rows.map((r) =>
        [
          formatDateTime(r.receivedAt),
          String(r.number),
          r.fullName ?? "",
          r.phone ?? "",
          r.email ?? "",
          r.client?.name ?? "",
          r.project?.name ?? "",
          r.status?.name ?? "",
          r.channel ? channelLabel(r.channel) : "",
          r.assignee?.name ?? "",
        ].map(esc).join(",")
      );
      const csv = "\uFEFF" + [head.map(esc).join(","), ...lines].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex flex-col gap-4">
      {/* פס סינון */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="חיפוש">
            <Input
              placeholder="שם, טלפון, אימייל, מס׳ ליד…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </Field>
          <Field label="לקוח">
            <Select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="all">כל הלקוחות</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="ערוץ">
            <Select value={channel} onChange={(e) => setChannel(e.target.value)}>
              <option value="">כל הערוצים</option>
              {CHANNELS.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="סטטוס">
            <Select value={systemKind} onChange={(e) => setSystemKind(e.target.value)}>
              <option value="">כל הסטטוסים</option>
              <option value="new">חדש</option>
              <option value="in_progress">בטיפול</option>
              <option value="won">עסקה</option>
              <option value="lost">אבוד</option>
            </Select>
          </Field>
          <Field label="סוג">
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">הכל</option>
              <option value="lead">ליד</option>
              <option value="call">שיחה</option>
            </Select>
          </Field>
          <Field label="מתאריך">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="עד תאריך">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-xs text-slate-500">
            {loading ? "טוען…" : `${total.toLocaleString("he-IL")} לידים`}
          </span>
          <Button size="sm" variant="ghost" disabled={exporting || total === 0} onClick={exportCsv}>
            {exporting ? "מייצא…" : "ייצוא CSV"}
          </Button>
        </div>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      {/* טבלה */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[820px] text-right text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th className="px-3 py-2.5 font-medium">תאריך</th>
              <th className="px-3 py-2.5 font-medium">ליד</th>
              <th className="px-3 py-2.5 font-medium">טלפון</th>
              <th className="px-3 py-2.5 font-medium">לקוח</th>
              <th className="px-3 py-2.5 font-medium">פרויקט</th>
              <th className="px-3 py-2.5 font-medium">סטטוס</th>
              <th className="px-3 py-2.5 font-medium">ערוץ</th>
              <th className="px-3 py-2.5 font-medium">נציג</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && !loading ? (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-xs text-slate-500">
                  אין לידים התואמים את הסינון.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => openLeadRow(r)}
                  className="cursor-pointer transition hover:bg-slate-50"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 text-[11px] text-slate-500">
                    {formatDateTime(r.receivedAt)}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="font-medium text-slate-800">{r.fullName || "—"}</span>
                    <span className="mr-1 text-[11px] text-slate-400">#{r.number}</span>
                  </td>
                  <td dir="ltr" className="whitespace-nowrap px-3 py-2.5 text-right text-slate-600">{r.phone || "—"}</td>
                  <td className="px-3 py-2.5 text-slate-600">{r.client?.name ?? "—"}</td>
                  <td className="px-3 py-2.5 text-slate-500">{r.project?.name ?? "—"}</td>
                  <td className="px-3 py-2.5">
                    {r.status ? (
                      <span
                        className="inline-block rounded-full px-2 py-0.5 text-[11px] font-medium text-white"
                        style={{ backgroundColor: r.status.color || "#64748b" }}
                      >
                        {r.status.name}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-400">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-500">{r.channel ? channelLabel(r.channel) : "—"}</td>
                  <td className="px-3 py-2.5 text-[11px] text-slate-500">{r.assignee?.name ?? "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* עימוד */}
      {pages > 1 ? (
        <div className="flex items-center justify-center gap-2">
          <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage((x) => x - 1)}>הקודם</Button>
          <span className="self-center text-xs text-slate-500">{page}/{pages}</span>
          <Button variant="ghost" size="sm" disabled={page >= pages} onClick={() => setPage((x) => x + 1)}>הבא</Button>
        </div>
      ) : null}

      {/* מגירת הליד — עם הסטטוסים/משתמשים של הלקוח של הליד */}
      {openLead && meta ? (
        <LeadDrawer
          leadId={openLead.id}
          statuses={meta.statuses}
          users={meta.users}
          onClose={() => { setOpenLead(null); setMeta(null); }}
          onChanged={load}
        />
      ) : openLead && !meta ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/20">
          <div className="rounded-xl bg-white px-4 py-3 text-sm text-slate-600 shadow-lg">טוען כרטיס…</div>
        </div>
      ) : null}
    </div>
  );
}
