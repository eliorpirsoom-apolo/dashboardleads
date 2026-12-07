"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/fetcher";
import { Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { Icon } from "@/components/Icon";
import Modal from "@/components/Modal";
import { useCollapse, CollapseBtn } from "@/components/settings/Collapse";

interface Ref {
  id: string;
  name: string;
}

interface Post {
  id: string;
  clientId: string;
  client: Ref | null;
  date: string; // "YYYY-MM-DD"
  facebook: boolean;
  instagram: boolean;
  tiktok: boolean;
  caption: string | null;
  note: string | null;
  mediaUrls: string | null;
  source: string; // "manual" | "facebook" | "instagram" | "tiktok"
  permalink: string | null;
  createdAt: string;
}

type Platform = "facebook" | "instagram" | "tiktok";
const PLATFORMS: { key: Platform; label: string; emoji: string }[] = [
  { key: "facebook", label: "פייסבוק", emoji: "📘" },
  { key: "instagram", label: "אינסטגרם", emoji: "📸" },
  { key: "tiktok", label: "טיקטוק", emoji: "🎵" },
];

const MONTHS = ["ינו", "פבר", "מרץ", "אפר", "מאי", "יונ", "יול", "אוג", "ספט", "אוק", "נוב", "דצמ"];
const MONTHS_FULL = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

// "YYYY-MM-DD" → "D.M" (תצוגה ברשימת החודש).
function dm(date: string): string {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  return `${Number(parts[2])}.${Number(parts[1])}`;
}
const pad2 = (n: number) => String(n).padStart(2, "0");

// counts[clientId][platform][month 1..12] = מספר הפוסטים.
type Counts = Record<string, Record<Platform, Record<number, number>>>;

export default function SocialContentBoard({ clients }: { clients: Ref[] }) {
  const nowYear = new Date().getFullYear();
  const [year, setYear] = useState(nowYear);
  const [month, setMonth] = useState(0); // 0 = כל השנה, 1-12 = חודש נבחר (הדגשה)
  const [filterClient, setFilterClient] = useState("");
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [drawer, setDrawer] = useState<{ clientId: string; clientName: string; month: number } | null>(null);
  const [adding, setAdding] = useState<null | { clientId?: string; date?: string }>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [collapsed, toggleCollapsed] = useCollapse("social-content-table");
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams({ year: String(year) });
      if (filterClient) sp.set("clientId", filterClient);
      const d = await api<{ posts: Post[] }>(`/api/social-content?${sp.toString()}`);
      setPosts(d.posts);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [year, filterClient]);
  useEffect(() => {
    load();
  }, [load]);

  // אגרגציה: ספירת פוסטים לכל לקוח × ערוץ × חודש.
  const counts = useMemo(() => {
    const c: Counts = {};
    for (const p of posts) {
      const m = Number(p.date.slice(5, 7));
      if (!m || m < 1 || m > 12) continue;
      const row = (c[p.clientId] ??= { facebook: {}, instagram: {}, tiktok: {} });
      for (const pl of PLATFORMS) {
        if (p[pl.key]) row[pl.key][m] = (row[pl.key][m] || 0) + 1;
      }
    }
    return c;
  }, [posts]);

  const rows = useMemo(
    () => (filterClient ? clients.filter((c) => c.id === filterClient) : clients),
    [clients, filterClient]
  );

  // פוסטים של לקוח בחודש מסוים (לרשימת המגירה) — חדש-למעלה.
  const drawerPosts = useMemo(() => {
    if (!drawer) return [];
    return posts
      .filter((p) => p.clientId === drawer.clientId && Number(p.date.slice(5, 7)) === drawer.month)
      .sort((a, b) => (a.date < b.date ? 1 : -1));
  }, [posts, drawer]);

  async function togglePost(p: Post, key: Platform) {
    const next = !p[key];
    setPosts((prev) => prev.map((x) => (x.id === p.id ? { ...x, [key]: next } : x)));
    try {
      await api(`/api/social-content/${p.id}`, { method: "PATCH", json: { [key]: next } });
    } catch (e: any) {
      setError(e.message);
      load();
    }
  }

  async function removePost(p: Post) {
    if (!confirm(`למחוק את הפוסט של ${dm(p.date)}? פעולה בלתי הפיכה.`)) return;
    try {
      await api(`/api/social-content/${p.id}`, { method: "DELETE" });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  const rowTotal = (clientId: string, key: Platform) =>
    Object.values(counts[clientId]?.[key] ?? {}).reduce((s, n) => s + n, 0);

  // משיכה ידנית מפייסבוק+אינסטגרם (לקוח מסונן, או כל הלקוחות).
  async function syncNow() {
    setSyncing(true);
    setSyncMsg("");
    try {
      const r = await api<{ facebook: number; instagram: number; clients: number; errors: string[] }>(
        "/api/admin-ops/social-content-sync",
        { method: "POST", json: filterClient ? { clientId: filterClient } : {} }
      );
      const total = r.facebook + r.instagram;
      setSyncMsg(
        `נמשכו ${total} פוסטים (📘 ${r.facebook} · 📸 ${r.instagram})` +
          (r.errors.length ? ` · ${r.errors.length} שגיאות` : "")
      );
      await load();
    } catch (e: any) {
      setSyncMsg("שגיאה: " + e.message);
    } finally {
      setSyncing(false);
    }
  }

  // תאריך ברירת מחדל להוספה מתוך מגירת חודש: היום אם זה החודש הנוכחי, אחרת ה-1 בחודש.
  function defaultDateFor(m: number): string {
    if (year === nowYear && m === new Date().getMonth() + 1) {
      return `${year}-${pad2(m)}-${pad2(new Date().getDate())}`;
    }
    return `${year}-${pad2(m)}-01`;
  }

  return (
    <div className="flex flex-col gap-4">
      {/* בקרת שנה + חודש + לקוח */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
          <button onClick={() => setYear((y) => y - 1)} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100">‹</button>
          <span className="min-w-16 text-center text-sm font-bold text-slate-800">{year}</span>
          <button onClick={() => setYear((y) => y + 1)} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100">›</button>
        </div>
        <Select value={month} onChange={(e) => setMonth(Number(e.target.value))} className="!w-36" title="הדגשת חודש">
          <option value={0}>כל השנה</option>
          {MONTHS_FULL.map((m, i) => (
            <option key={m} value={i + 1}>{m}</option>
          ))}
        </Select>
        <Select value={filterClient} onChange={(e) => setFilterClient(e.target.value)} className="!w-48">
          <option value="">כל הלקוחות</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
        <div className="mr-auto flex items-center gap-2">
          <Button variant="ghost" onClick={syncNow} disabled={syncing} title="משיכת הפוסטים שפורסמו בפייסבוק ובאינסטגרם">
            🔄 {syncing ? "מסנכרן…" : "סנכרן מהעמודים"}
          </Button>
          <Button onClick={() => setAdding({})}>
            <Icon name="plus" className="h-4 w-4" />
            תוכן חדש
          </Button>
        </div>
      </div>

      {syncMsg ? <p className="text-xs text-slate-500">{syncMsg}</p> : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <Card className="!p-0">
        <div className="flex items-center gap-2 px-4 py-3">
          <h3 className="text-sm font-bold text-slate-700">לוח התוכן {year}</h3>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{posts.length} פוסטים</span>
          <div className="mr-auto">
            <CollapseBtn collapsed={collapsed} onClick={toggleCollapsed} />
          </div>
        </div>

        {collapsed ? null : loading ? (
          <p className="p-6 text-center text-sm text-slate-500">טוען…</p>
        ) : rows.length === 0 ? (
          <p className="p-6 text-center text-sm text-slate-500">אין לקוחות פעילים.</p>
        ) : (
          <div className="thin-scroll max-h-[75vh] overflow-auto">
            <table className="w-full min-w-[760px] border-collapse text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50">
                  <th className="sticky right-0 top-0 z-30 min-w-[150px] bg-slate-50 px-3 py-2 text-slate-600">לקוח</th>
                  <th className="sticky top-0 z-20 min-w-[84px] bg-slate-50 px-2 py-2 text-slate-500">ערוץ</th>
                  {MONTHS.map((m, i) => (
                    <th
                      key={m}
                      className={`sticky top-0 z-20 min-w-[46px] px-1 py-2 text-center font-medium ${month === i + 1 ? "bg-[#ebeefb] text-[#3a5bd9]" : "bg-slate-50 text-slate-500"}`}
                    >
                      {m}
                    </th>
                  ))}
                  <th className="sticky top-0 z-20 min-w-[52px] bg-slate-50 px-2 py-2 text-center text-slate-600">סה״כ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((cl) =>
                  PLATFORMS.map((pl, pi) => (
                    <tr key={`${cl.id}-${pl.key}`} className={`hover:bg-slate-50/50 ${pi === PLATFORMS.length - 1 ? "border-b border-slate-200" : ""}`}>
                      {pi === 0 ? (
                        <td rowSpan={PLATFORMS.length} className="sticky right-0 z-10 border-l border-slate-100 bg-white px-3 py-1.5 align-top font-medium text-slate-800">
                          <span className="truncate">{cl.name}</span>
                        </td>
                      ) : null}
                      <td className="whitespace-nowrap px-2 py-1 text-[11px] font-medium text-slate-500">
                        {pl.emoji} {pl.label}
                      </td>
                      {MONTHS.map((_, i) => {
                        const mNum = i + 1;
                        const n = counts[cl.id]?.[pl.key]?.[mNum] ?? 0;
                        const selected = month === mNum;
                        return (
                          <td
                            key={mNum}
                            className={`px-1 py-1 text-center ${selected ? "bg-[#3a5bd90d] ring-1 ring-inset ring-[#3a5bd9]/20" : ""}`}
                          >
                            <button
                              onClick={() => setDrawer({ clientId: cl.id, clientName: cl.name, month: mNum })}
                              title={`${cl.name} · ${pl.label} · ${MONTHS_FULL[i]} — ${n ? `${n} פוסטים` : "אין תוכן, לחצו להוספה"}`}
                              className="inline-flex items-center justify-center"
                            >
                              {n > 0 ? (
                                <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-emerald-500 px-1.5 text-[11px] font-bold text-white">{n}</span>
                              ) : (
                                <span className="inline-block h-5 w-5 rounded-full border border-slate-200 transition hover:border-emerald-400" />
                              )}
                            </button>
                          </td>
                        );
                      })}
                      <td className="px-2 py-1.5 text-center font-bold text-slate-800">
                        {rowTotal(cl.id, pl.key) || "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {drawer ? (
        <MonthDrawer
          title={`${drawer.clientName} — ${MONTHS_FULL[drawer.month - 1]} ${year}`}
          posts={drawerPosts}
          onToggle={togglePost}
          onEditPost={(p) => setEditingPost(p)}
          onDelete={removePost}
          onAdd={() => setAdding({ clientId: drawer.clientId, date: defaultDateFor(drawer.month) })}
          onClose={() => setDrawer(null)}
        />
      ) : null}

      {adding ? (
        <PostModal
          initial={null}
          prefill={adding}
          clients={clients}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            load();
          }}
        />
      ) : null}

      {editingPost ? (
        <PostModal
          initial={editingPost}
          clients={clients}
          onClose={() => setEditingPost(null)}
          onSaved={() => {
            setEditingPost(null);
            load();
          }}
        />
      ) : null}
    </div>
  );
}

// ✓ ירוק כשפורסם, עיגול ריק כשלא (toggle בודד בשורת המגירה).
function ChannelToggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      title={`${label} — ${on ? "פורסם (לחצו לביטול)" : "לא פורסם (לחצו לסימון)"}`}
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
        on ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-300 text-slate-400"
      }`}
    >
      <span>{on ? "✓" : "○"}</span>
      {label}
    </button>
  );
}

// מגירת חודש — רשימת הפוסטים של לקוח בחודש, עם טוגל ערוץ מהיר, עריכה ומחיקה.
function MonthDrawer({
  title,
  posts,
  onToggle,
  onEditPost,
  onDelete,
  onAdd,
  onClose,
}: {
  title: string;
  posts: Post[];
  onToggle: (p: Post, key: Platform) => void;
  onEditPost: (p: Post) => void;
  onDelete: (p: Post) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="flex flex-col gap-3">
        {posts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">
            אין תוכן בחודש הזה — לחצו &quot;הוספת פוסט&quot;.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {posts.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">{dm(p.date)}</span>
                  {p.source !== "manual" ? (
                    <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700" title="נמשך אוטומטית מהעמוד">
                      מהעמוד
                    </span>
                  ) : null}
                  {PLATFORMS.map((pl) => (
                    <ChannelToggle key={pl.key} on={p[pl.key]} onClick={() => onToggle(p, pl.key)} label={pl.label} />
                  ))}
                  <div className="mr-auto flex items-center gap-0.5">
                    {p.permalink ? (
                      <a href={p.permalink} target="_blank" rel="noopener noreferrer" className="rounded p-1.5 text-slate-400 hover:text-[#3a5bd9]" title="פתיחת הפוסט החי">
                        <Icon name="link" className="h-3.5 w-3.5" />
                      </a>
                    ) : null}
                    <button onClick={() => onEditPost(p)} className="rounded p-1.5 text-slate-400 hover:text-[#3a5bd9]" title="עריכה">
                      <Icon name="edit" className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => onDelete(p)} className="rounded p-1.5 text-slate-400 hover:text-red-600" title="מחיקה">
                      <Icon name="trash" className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                {p.caption ? <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-600">{p.caption}</p> : null}
                {p.note ? <p className="mt-1 text-xs text-slate-400">הערה: {p.note}</p> : null}
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2 border-t border-slate-100 pt-3">
          <Button onClick={onAdd}>
            <Icon name="plus" className="h-4 w-4" />
            הוספת פוסט
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>סגירה</Button>
        </div>
      </div>
    </Modal>
  );
}

// הוספה / עריכה של פוסט בודד — לקוח, תאריך, ערוצים, קופי, הערה.
function PostModal({
  initial,
  prefill,
  clients,
  onClose,
  onSaved,
}: {
  initial: Post | null;
  prefill?: { clientId?: string; date?: string };
  clients: Ref[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const todayKey = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  })();
  const [clientId, setClientId] = useState(initial?.clientId ?? prefill?.clientId ?? "");
  const [date, setDate] = useState(initial?.date ?? prefill?.date ?? todayKey);
  const [facebook, setFacebook] = useState(initial?.facebook ?? false);
  const [instagram, setInstagram] = useState(initial?.instagram ?? false);
  const [tiktok, setTiktok] = useState(initial?.tiktok ?? false);
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const flags: Record<Platform, [boolean, (v: boolean) => void]> = {
    facebook: [facebook, setFacebook],
    instagram: [instagram, setInstagram],
    tiktok: [tiktok, setTiktok],
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) return setErr("יש לבחור לקוח");
    if (!date) return setErr("יש לבחור תאריך");
    setBusy(true);
    setErr("");
    const payload = { clientId, date, facebook, instagram, tiktok, caption: caption.trim() || null, note: note.trim() || null };
    try {
      if (initial) await api(`/api/social-content/${initial.id}`, { method: "PATCH", json: payload });
      else await api("/api/social-content", { method: "POST", json: payload });
      onSaved();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  const title = initial ? `עריכת פוסט — ${initial.client?.name ?? ""}` : "פוסט חדש";

  return (
    <Modal title={title} onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <div className="min-w-[180px] flex-1">
            <Field label="לקוח">
              <Select value={clientId} onChange={(e) => setClientId(e.target.value)} disabled={!!initial} required>
                <option value="">— בחר לקוח —</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="w-40">
            <Field label="תאריך">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
            </Field>
          </div>
        </div>

        <div>
          <p className="mb-1 text-sm font-medium text-slate-600">פורסם בערוצים</p>
          <div className="flex flex-wrap gap-2">
            {PLATFORMS.map((pl) => {
              const [on, setOn] = flags[pl.key];
              return (
                <button
                  key={pl.key}
                  type="button"
                  onClick={() => setOn(!on)}
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition ${
                    on ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-slate-300 text-slate-500"
                  }`}
                >
                  <span>{on ? "✓" : "○"}</span>
                  {pl.emoji} {pl.label}
                </button>
              );
            })}
          </div>
        </div>

        <Field label="קופי / תוכן">
          <Textarea rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="הטקסט שעולה לפוסט…" />
        </Field>

        <Field label="הערה (אופציונלי)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: ממתין לאישור לקוח / קישור למדיה…" />
        </Field>

        {err ? <p className="text-sm text-red-600">{err}</p> : null}
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={busy}>{busy ? "שומר…" : "שמירה"}</Button>
          <Button type="button" variant="ghost" onClick={onClose}>ביטול</Button>
        </div>
      </form>
    </Modal>
  );
}
