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
  createdAt: string;
}

type Platform = "facebook" | "instagram" | "tiktok";
const PLATFORMS: { key: Platform; label: string; emoji: string }[] = [
  { key: "facebook", label: "פייסבוק", emoji: "📘" },
  { key: "instagram", label: "אינסטגרם", emoji: "📸" },
  { key: "tiktok", label: "טיקטוק", emoji: "🎵" },
];

// "YYYY-MM-DD" → "D.M" (לתצוגה בטבלה; השנה בכותרת הקבוצה).
function dm(date: string): string {
  const parts = date.split("-");
  if (parts.length !== 3) return date;
  return `${Number(parts[2])}.${Number(parts[1])}`;
}

// היום בשעון המשרד (ישראל) כ-"YYYY-MM-DD" — ברירת מחדל לשורה חדשה.
function todayKey(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export default function SocialContentBoard({ clients }: { clients: Ref[] }) {
  const [posts, setPosts] = useState<Post[]>([]);
  const [filterClient, setFilterClient] = useState("");
  const [filterPlatform, setFilterPlatform] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Post | "new" | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [collapsed, toggleCollapsed] = useCollapse("social-content-table");
  const [closedYears, setClosedYears] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (filterClient) sp.set("clientId", filterClient);
      if (filterPlatform) sp.set("platform", filterPlatform);
      if (q.trim()) sp.set("q", q.trim());
      const qs = sp.toString();
      const d = await api<{ posts: Post[] }>(`/api/social-content${qs ? `?${qs}` : ""}`);
      setPosts(d.posts);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filterClient, filterPlatform, q]);
  useEffect(() => {
    load();
  }, [load]);

  // קיבוץ לפי שנה — חדש-למעלה (ה-API כבר מחזיר date desc).
  const groups = useMemo(() => {
    const map = new Map<string, Post[]>();
    for (const p of posts) {
      const year = p.date.slice(0, 4) || "—";
      const arr = map.get(year);
      if (arr) arr.push(p);
      else map.set(year, [p]);
    }
    return [...map.entries()].map(([year, items]) => ({ year, items }));
  }, [posts]);

  // עדכון טוגל ערוץ — אופטימי, עם שמירה מיידית.
  async function toggle(p: Post, key: Platform) {
    const next = !p[key];
    setPosts((prev) => prev.map((x) => (x.id === p.id ? { ...x, [key]: next } : x)));
    try {
      await api(`/api/social-content/${p.id}`, { method: "PATCH", json: { [key]: next } });
    } catch (e: any) {
      setError(e.message);
      load();
    }
  }

  async function remove(p: Post) {
    if (!confirm(`למחוק את השורה של ${p.client?.name ?? "הלקוח"} (${dm(p.date)})? פעולה בלתי הפיכה.`)) return;
    try {
      await api(`/api/social-content/${p.id}`, { method: "DELETE" });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  function toggleYear(year: string) {
    setClosedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) next.delete(year);
      else next.add(year);
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {/* סרגל סינון + הוספה */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={filterClient} onChange={(e) => setFilterClient(e.target.value)} className="!w-48">
          <option value="">כל הלקוחות</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
        <Select value={filterPlatform} onChange={(e) => setFilterPlatform(e.target.value)} className="!w-40">
          <option value="">כל הערוצים</option>
          {PLATFORMS.map((pl) => (
            <option key={pl.key} value={pl.key}>{pl.label}</option>
          ))}
        </Select>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="חיפוש בקופי / לקוח…"
          className="!w-56"
        />
        <div className="mr-auto">
          <Button onClick={() => setEditing("new")}>
            <Icon name="plus" className="h-4 w-4" />
            שורה חדשה
          </Button>
        </div>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <Card>
        <div className="mb-3 flex items-center gap-2">
          <h3 className="text-sm font-bold text-slate-700">לוח התוכן</h3>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{posts.length}</span>
          <div className="mr-auto">
            <CollapseBtn collapsed={collapsed} onClick={toggleCollapsed} />
          </div>
        </div>

        {collapsed ? null : loading ? (
          <p className="py-6 text-center text-sm text-slate-500">טוען…</p>
        ) : posts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500">
            אין תוכן עדיין — לחצו &quot;שורה חדשה&quot; כדי להוסיף פוסט ראשון.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="px-3 py-2 text-right font-medium">שם הלקוח</th>
                  <th className="w-20 px-3 py-2 text-center font-medium">תאריך</th>
                  {PLATFORMS.map((pl) => (
                    <th key={pl.key} className="w-24 px-2 py-2 text-center font-medium">
                      {pl.emoji} {pl.label}
                    </th>
                  ))}
                  <th className="w-16 px-2 py-2" />
                </tr>
              </thead>
              {groups.map((g) => {
                const yearClosed = closedYears.has(g.year);
                return (
                  <tbody key={g.year}>
                    <tr className="bg-slate-50">
                      <td colSpan={6} className="px-3 py-1.5">
                        <button
                          onClick={() => toggleYear(g.year)}
                          className="flex items-center gap-2 text-xs font-bold text-slate-600"
                        >
                          <span className={`transition-transform ${yearClosed ? "" : "rotate-90"}`}>▸</span>
                          {g.year}
                          <span className="font-normal text-slate-400">· {g.items.length}</span>
                        </button>
                      </td>
                    </tr>
                    {yearClosed
                      ? null
                      : g.items.map((p) => (
                          <tr key={p.id} className="border-b border-slate-100 hover:bg-slate-50/60">
                            <td className="px-3 py-2">
                              <button
                                onClick={() => setEditing(p)}
                                className="flex items-center gap-1.5 text-right font-medium text-slate-800 hover:text-[#3a5bd9]"
                                title="פתיחת התוכן"
                              >
                                {p.client?.name ?? "—"}
                                {p.caption ? <span title="יש קופי">📝</span> : null}
                              </button>
                            </td>
                            <td className="px-3 py-2 text-center text-slate-500">{dm(p.date)}</td>
                            {PLATFORMS.map((pl) => (
                              <td key={pl.key} className="px-2 py-2 text-center">
                                <ChannelToggle on={p[pl.key]} onClick={() => toggle(p, pl.key)} label={pl.label} />
                              </td>
                            ))}
                            <td className="px-2 py-2">
                              <div className="flex items-center justify-center gap-0.5">
                                <button
                                  onClick={() => setEditing(p)}
                                  className="rounded p-1.5 text-slate-400 hover:text-[#3a5bd9]"
                                  title="עריכה"
                                >
                                  <Icon name="edit" className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  onClick={() => remove(p)}
                                  className="rounded p-1.5 text-slate-400 hover:text-red-600"
                                  title="מחיקה"
                                >
                                  <Icon name="trash" className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </Card>

      {editing ? (
        <PostModal
          initial={editing === "new" ? null : editing}
          clients={clients}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      ) : null}
    </div>
  );
}

// תא ערוץ — ✓ ירוק כשפורסם, עיגול ריק כשלא. לחיצה מסמנת/מבטלת.
function ChannelToggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      title={`${label} — ${on ? "פורסם (לחצו לביטול)" : "לא פורסם (לחצו לסימון)"}`}
      className="inline-flex items-center justify-center"
    >
      <span
        className={`inline-flex h-6 w-6 items-center justify-center rounded-full border text-xs transition ${
          on
            ? "border-emerald-500 bg-emerald-500 text-white"
            : "border-slate-300 bg-white text-transparent hover:border-emerald-400"
        }`}
      >
        ✓
      </span>
    </button>
  );
}

// מגירת תוכן — יצירה / עריכה: לקוח, תאריך, ערוצים, קופי, הערה.
function PostModal({
  initial,
  clients,
  onClose,
  onSaved,
}: {
  initial: Post | null;
  clients: Ref[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [clientId, setClientId] = useState(initial?.clientId ?? "");
  const [date, setDate] = useState(initial?.date ?? todayKey());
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
    const payload = {
      clientId,
      date,
      facebook,
      instagram,
      tiktok,
      caption: caption.trim() || null,
      note: note.trim() || null,
    };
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

  const title = initial ? `עריכת תוכן — ${initial.client?.name ?? ""}` : "שורת תוכן חדשה";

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
