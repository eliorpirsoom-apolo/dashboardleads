"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/fetcher";
import { Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { Icon } from "@/components/Icon";
import Modal from "@/components/Modal";
import { uploadFileWithProgress, newUploadId, type UploadRow } from "@/lib/uploadWithProgress";

interface Ref {
  id: string;
  name: string;
}

interface MediaView {
  id: string;
  name: string | null;
  mime: string | null;
  kind: "upload" | "external";
  image: boolean;
  video: boolean;
  src: string;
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
  media: MediaView[];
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

const MONTHS_FULL = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const WEEKDAYS = ["א", "ב", "ג", "ד", "ה", "ו", "ש"]; // ראשון → שבת (RTL: ראשון מימין)

const pad2 = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;

export default function SocialContentBoard({ clients }: { clients: Ref[] }) {
  const now = new Date();
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1); // 1-12
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState<null | { date?: string }>(null);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");
  const [sharing, setSharing] = useState(false);

  const clientName = useMemo(() => clients.find((c) => c.id === clientId)?.name ?? "", [clients, clientId]);

  const load = useCallback(async () => {
    if (!clientId) {
      setPosts([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const sp = new URLSearchParams({ clientId, year: String(year) });
      const d = await api<{ posts: Post[] }>(`/api/social-content?${sp.toString()}`);
      setPosts(d.posts);
      setError("");
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [clientId, year]);
  useEffect(() => {
    load();
  }, [load]);

  // פוסטים לפי יום בחודש הנבחר — חדש-למעלה בתוך כל יום.
  const byDay = useMemo(() => {
    const map: Record<number, Post[]> = {};
    for (const p of posts) {
      const parts = p.date.split("-").map(Number);
      if (parts[0] !== year || parts[1] !== month) continue;
      (map[parts[2]] ??= []).push(p);
    }
    for (const k of Object.keys(map)) map[Number(k)].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return map;
  }, [posts, year, month]);

  const monthCount = useMemo(() => Object.values(byDay).reduce((s, arr) => s + arr.length, 0), [byDay]);

  const firstWeekday = new Date(year, month - 1, 1).getDay(); // 0=ראשון
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  function prevMonth() {
    setMonth((m) => {
      if (m === 1) {
        setYear((y) => y - 1);
        return 12;
      }
      return m - 1;
    });
  }
  function nextMonth() {
    setMonth((m) => {
      if (m === 12) {
        setYear((y) => y + 1);
        return 1;
      }
      return m + 1;
    });
  }

  async function removePost(p: Post) {
    if (!confirm(`למחוק את הפוסט של ${p.date}? פעולה בלתי הפיכה.`)) return;
    try {
      await api(`/api/social-content/${p.id}`, { method: "DELETE" });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function syncNow() {
    setSyncing(true);
    setSyncMsg("");
    try {
      const r = await api<{ facebook: number; instagram: number; clients: number; errors: string[] }>(
        "/api/admin-ops/social-content-sync",
        { method: "POST", json: clientId ? { clientId } : {} }
      );
      const total = r.facebook + r.instagram;
      setSyncMsg(`נמשכו ${total} פוסטים (📘 ${r.facebook} · 📸 ${r.instagram})` + (r.errors.length ? ` · ${r.errors.length} שגיאות` : ""));
      await load();
    } catch (e: any) {
      setSyncMsg("שגיאה: " + e.message);
    } finally {
      setSyncing(false);
    }
  }

  const todayKey = ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());

  return (
    <div className="flex flex-col gap-4">
      {/* בקרה: לקוח + ניווט חודשים */}
      <div className="flex flex-wrap items-center gap-3">
        <Select value={clientId} onChange={(e) => setClientId(e.target.value)} className="!w-56" title="בחירת לקוח">
          <option value="">— בחרו לקוח —</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>

        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
          <button onClick={prevMonth} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" title="חודש קודם">›</button>
          <span className="min-w-[120px] text-center text-sm font-bold text-slate-800">{MONTHS_FULL[month - 1]} {year}</span>
          <button onClick={nextMonth} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100" title="חודש הבא">‹</button>
          <button
            onClick={() => {
              setYear(now.getFullYear());
              setMonth(now.getMonth() + 1);
            }}
            className="ml-1 rounded-lg px-2 py-1 text-xs text-[#3a5bd9] hover:bg-slate-100"
            title="חזרה לחודש הנוכחי"
          >
            היום
          </button>
        </div>

        <div className="mr-auto flex items-center gap-2">
          <Button variant="ghost" onClick={() => setSharing(true)} disabled={!clientId} title="קישור צפייה ללקוח — לוח התוכן שלו">
            🔗 קישור ללקוח
          </Button>
          <Button variant="ghost" onClick={syncNow} disabled={syncing || !clientId} title="משיכת הפוסטים שפורסמו בפייסבוק ובאינסטגרם">
            🔄 {syncing ? "מסנכרן…" : "סנכרן מהעמודים"}
          </Button>
          <Button onClick={() => setAdding({})} disabled={!clientId}>
            <Icon name="plus" className="h-4 w-4" />
            תוכן חדש
          </Button>
        </div>
      </div>

      {syncMsg ? <p className="text-xs text-slate-500">{syncMsg}</p> : null}
      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      {!clientId ? (
        <Card className="py-16 text-center text-sm text-slate-500">בחרו לקוח כדי לראות את לוח התוכן שלו.</Card>
      ) : (
        <Card className="!p-0">
          <div className="flex items-center gap-2 px-4 py-3">
            <h3 className="text-sm font-bold text-slate-700">{clientName} · {MONTHS_FULL[month - 1]} {year}</h3>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">{monthCount} פוסטים</span>
          </div>

          {loading ? (
            <p className="p-10 text-center text-sm text-slate-500">טוען…</p>
          ) : (
            <div className="px-3 pb-4">
              {/* כותרות ימים */}
              <div dir="rtl" className="mb-1 grid grid-cols-7 gap-1.5">
                {WEEKDAYS.map((w) => (
                  <div key={w} className="py-1 text-center text-xs font-bold text-slate-400">{w}</div>
                ))}
              </div>
              {/* תאי הלוח */}
              <div dir="rtl" className="grid grid-cols-7 gap-1.5">
                {cells.map((day, i) => {
                  if (day === null) return <div key={`b${i}`} className="min-h-[104px] rounded-xl bg-slate-50/40" />;
                  const dayKey = ymd(year, month, day);
                  const dayPosts = byDay[day] ?? [];
                  const isToday = dayKey === todayKey;
                  return (
                    <div
                      key={day}
                      className={`group relative min-h-[104px] rounded-xl border bg-white p-1.5 transition ${
                        isToday ? "border-[#3a5bd9] ring-1 ring-[#3a5bd9]/20" : "border-slate-200 hover:border-slate-300"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span className={`text-[11px] font-bold ${isToday ? "text-[#3a5bd9]" : "text-slate-400"}`}>{day}</span>
                        <button
                          onClick={() => setAdding({ date: dayKey })}
                          className="rounded p-0.5 text-slate-300 opacity-0 transition hover:bg-slate-100 hover:text-[#3a5bd9] group-hover:opacity-100"
                          title="הוספת פוסט ליום זה"
                        >
                          <Icon name="plus" className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-col gap-1">
                        {dayPosts.map((p) => (
                          <DayPostChip key={p.id} post={p} onClick={() => setEditingPost(p)} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Card>
      )}

      {adding ? (
        <PostModal
          initial={null}
          prefill={{ clientId, date: adding.date }}
          clients={clients}
          lockedClientId={clientId}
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
          lockedClientId={clientId}
          onClose={() => setEditingPost(null)}
          onSaved={() => {
            setEditingPost(null);
            load();
          }}
        />
      ) : null}

      {sharing && clientId ? (
        <ShareModal clientId={clientId} clientName={clientName} onClose={() => setSharing(false)} />
      ) : null}
    </div>
  );
}

// ניהול קישור הצפייה הציבורי של הלקוח — יצירה, העתקה, רענון וביטול.
function ShareModal({ clientId, clientName, onClose }: { clientId: string; clientName: string; onClose: () => void }) {
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);

  const url = token ? `${typeof window !== "undefined" ? window.location.origin : ""}/social/${token}` : "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<{ token: string | null }>(`/api/social-content/share?clientId=${clientId}`);
      setToken(d.token);
      setErr("");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [clientId]);
  useEffect(() => {
    load();
  }, [load]);

  async function create(rotate = false) {
    setBusy(true);
    setErr("");
    try {
      const d = await api<{ token: string }>("/api/social-content/share", { method: "POST", json: { clientId, rotate } });
      setToken(d.token);
      setCopied(false);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!confirm("לבטל את הקישור? הלקוח לא יוכל לצפות יותר (אפשר ליצור קישור חדש בהמשך).")) return;
    setBusy(true);
    setErr("");
    try {
      await api(`/api/social-content/share?clientId=${clientId}`, { method: "DELETE" });
      setToken(null);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErr("העתקה נכשלה — העתיקו ידנית");
    }
  }

  return (
    <Modal title={`קישור ללקוח — ${clientName}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-slate-500">
          קישור צפייה בלבד ללוח התוכן של הלקוח — כל הפוסטים, המדיה והקופי. אפשר לשלוח ללקוח בוואטסאפ או במייל. לא נדרשת התחברות.
        </p>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">טוען…</p>
        ) : token ? (
          <>
            <div className="flex items-center gap-2">
              <Input value={url} readOnly onFocus={(e) => e.currentTarget.select()} className="flex-1 text-left" dir="ltr" />
              <Button type="button" onClick={copy}>{copied ? "הועתק ✓" : "העתקה"}</Button>
            </div>
            <div className="flex items-center gap-2">
              <a href={url} target="_blank" rel="noopener noreferrer" className="text-sm text-[#3a5bd9] hover:underline">פתיחה בלשונית חדשה</a>
              <span className="mr-auto" />
              <Button type="button" variant="ghost" onClick={() => create(true)} disabled={busy}>רענון קישור</Button>
              <Button type="button" variant="danger" onClick={revoke} disabled={busy}>ביטול קישור</Button>
            </div>
            <p className="text-xs text-slate-400">רענון מבטל את הקישור הישן ומייצר חדש. ביטול מסיר את הגישה לגמרי.</p>
          </>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-slate-500">עדיין אין קישור פעיל ללקוח הזה.</p>
            <Button type="button" onClick={() => create(false)} disabled={busy}>{busy ? "יוצר…" : "יצירת קישור"}</Button>
          </div>
        )}

        {err ? <p className="text-sm text-red-600">{err}</p> : null}
      </div>
    </Modal>
  );
}

// צ׳יפ פוסט בתא יום — תמונה ממוזערת (אם יש), תגיות ערוץ וקטע מהקופי.
function DayPostChip({ post, onClick }: { post: Post; onClick: () => void }) {
  const first = post.media[0];
  const extra = post.media.length - 1;
  return (
    <button
      onClick={onClick}
      className="w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-right transition hover:border-[#3a5bd9]/40 hover:bg-[#3a5bd9]/5"
      title={post.caption || "פוסט"}
    >
      {first ? (
        <div className="relative h-14 w-full bg-slate-100">
          {first.video ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <video src={first.src} muted playsInline className="h-14 w-full object-cover" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={first.src} alt="" className="h-14 w-full object-cover" />
          )}
          {extra > 0 ? (
            <span className="absolute bottom-0.5 left-0.5 rounded bg-black/60 px-1 text-[9px] font-bold text-white">+{extra}</span>
          ) : null}
          {first.video ? <span className="absolute inset-0 flex items-center justify-center text-lg text-white/90">▶</span> : null}
        </div>
      ) : null}
      <div className="px-1.5 py-1">
        <div className="flex items-center gap-0.5">
          {PLATFORMS.filter((pl) => post[pl.key]).map((pl) => (
            <span key={pl.key} className="text-[10px]" title={pl.label}>{pl.emoji}</span>
          ))}
          {post.source !== "manual" ? <span className="text-[9px] text-sky-600" title="נמשך מהעמוד">●</span> : null}
        </div>
        {post.caption ? <p className="mt-0.5 line-clamp-2 text-[10px] leading-tight text-slate-600">{post.caption}</p> : null}
      </div>
    </button>
  );
}

// הוספה / עריכה של פוסט — כולל ניהול מדיה (העלאה לאחסון שלנו).
function PostModal({
  initial,
  prefill,
  clients,
  lockedClientId,
  onClose,
  onSaved,
}: {
  initial: Post | null;
  prefill?: { clientId?: string; date?: string };
  clients: Ref[];
  lockedClientId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const todayKey = (() => {
    const d = new Date();
    return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  })();
  const [clientId, setClientId] = useState(initial?.clientId ?? prefill?.clientId ?? lockedClientId ?? "");
  const [date, setDate] = useState(initial?.date ?? prefill?.date ?? todayKey);
  const [facebook, setFacebook] = useState(initial?.facebook ?? false);
  const [instagram, setInstagram] = useState(initial?.instagram ?? false);
  const [tiktok, setTiktok] = useState(initial?.tiktok ?? false);
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // מדיה: בעריכה — רשימה חיה מהשרת; בהוספה — קבצים ממתינים שיועלו אחרי יצירת הפוסט.
  const [media, setMedia] = useState<MediaView[]>(initial?.media ?? []);
  const [pending, setPending] = useState<{ id: string; file: File }[]>([]);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [preview, setPreview] = useState<MediaView | null>(null);

  const flags: Record<Platform, [boolean, (v: boolean) => void]> = {
    facebook: [facebook, setFacebook],
    instagram: [instagram, setInstagram],
    tiktok: [tiktok, setTiktok],
  };

  // העלאה חיה (מצב עריכה) — מעלה לאחסון ומצרף לפוסט מיד.
  async function uploadToExisting(files: File[], postId: string, cid: string) {
    const rows: UploadRow[] = files.map((f) => ({ id: newUploadId(), name: f.name, pct: 0, status: "uploading" }));
    setUploads((u) => [...u, ...rows]);
    const upd = (id: string, patch: Partial<UploadRow>) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const row = rows[i];
      try {
        const res = await uploadFileWithProgress(file, { clientId: cid, category: "social" }, (pct) => upd(row.id, { pct }));
        upd(row.id, { pct: 100, status: "finalizing" });
        const r = await api<{ media: MediaView[] }>(`/api/social-content/${postId}/media`, {
          method: "POST",
          json: { key: res.key, name: res.fileName, mime: res.mimeType },
        });
        setMedia(r.media);
        upd(row.id, { status: "done" });
      } catch (e: any) {
        upd(row.id, { status: "error", error: e.message });
        setErr(e.message);
      }
    }
    setTimeout(() => setUploads((u) => u.filter((x) => x.status === "error")), 2500);
  }

  function onPickFiles(list: FileList | null) {
    const files = list ? Array.from(list) : [];
    if (files.length === 0) return;
    if (initial) {
      uploadToExisting(files, initial.id, clientId);
    } else {
      setPending((p) => [...p, ...files.map((file) => ({ id: newUploadId(), file }))]);
    }
  }

  async function removeExisting(m: MediaView) {
    if (!initial) return;
    if (!confirm("להסיר את המדיה הזו מהפוסט?")) return;
    try {
      await api(`/api/social-content/${initial.id}/media/${m.id}`, { method: "DELETE" });
      setMedia((prev) => prev.filter((x) => x.id !== m.id));
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) return setErr("יש לבחור לקוח");
    if (!date) return setErr("יש לבחור תאריך");
    setBusy(true);
    setErr("");
    const payload = { clientId, date, facebook, instagram, tiktok, caption: caption.trim() || null, note: note.trim() || null };
    try {
      if (initial) {
        await api(`/api/social-content/${initial.id}`, { method: "PATCH", json: payload });
      } else {
        const r = await api<{ post: { id: string } }>("/api/social-content", { method: "POST", json: payload });
        // העלאת הקבצים הממתינים אחרי יצירת הפוסט.
        if (pending.length) await uploadToExisting(pending.map((p) => p.file), r.post.id, clientId);
      }
      onSaved();
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  }

  const title = initial ? `עריכת פוסט — ${initial.client?.name ?? ""}` : "פוסט חדש";
  const uploading = uploads.some((u) => u.status === "uploading" || u.status === "finalizing");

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

        {/* מדיה */}
        <div>
          <div className="mb-1 flex items-center justify-between">
            <p className="text-sm font-medium text-slate-600">מדיה (תמונות / וידאו)</p>
            <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1 text-xs text-slate-600 hover:border-[#3a5bd9] hover:text-[#3a5bd9]">
              <Icon name="upload" className="h-3.5 w-3.5" />
              העלאה
              <input type="file" accept="image/*,video/*" multiple className="hidden" onChange={(e) => { onPickFiles(e.target.files); e.target.value = ""; }} />
            </label>
          </div>

          {media.length === 0 && pending.length === 0 && uploads.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">אין מדיה — העלו תמונות או סרטונים לפוסט.</p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {media.map((m) => (
                <div key={m.id} className="group relative overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                  <button type="button" onClick={() => setPreview(m)} className="block h-24 w-full" title={m.name || "מדיה"}>
                    {m.video ? (
                      // eslint-disable-next-line jsx-a11y/media-has-caption
                      <video src={m.src} muted playsInline className="h-24 w-full object-cover" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.src} alt={m.name || ""} className="h-24 w-full object-cover" />
                    )}
                    {m.video ? <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-2xl text-white/90">▶</span> : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeExisting(m)}
                    className="absolute left-1 top-1 rounded-full bg-black/55 px-1.5 text-xs text-white opacity-0 transition hover:bg-red-600 group-hover:opacity-100"
                    title="הסרה"
                  >
                    ×
                  </button>
                </div>
              ))}
              {pending.map((p) => (
                <div key={p.id} className="relative flex h-24 items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50 px-1 text-center text-[10px] text-slate-500">
                  {p.file.name}
                  <button
                    type="button"
                    onClick={() => setPending((prev) => prev.filter((x) => x.id !== p.id))}
                    className="absolute left-1 top-1 rounded-full bg-black/55 px-1.5 text-xs text-white hover:bg-red-600"
                    title="הסרה"
                  >
                    ×
                  </button>
                  <span className="absolute bottom-0.5 right-0.5 rounded bg-amber-500/90 px-1 text-[9px] font-bold text-white">ממתין</span>
                </div>
              ))}
            </div>
          )}

          {uploads.length ? (
            <div className="mt-2 flex flex-col gap-1">
              {uploads.map((u) => (
                <div key={u.id} className="text-[11px] text-slate-500">
                  {u.name} — {u.status === "error" ? <span className="text-red-600">{u.error}</span> : u.status === "done" ? "✓" : `${u.pct}%`}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        <Field label="קופי / תוכן">
          <Textarea rows={5} value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="הטקסט שעולה לפוסט…" />
        </Field>

        <Field label="הערה (אופציונלי)">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="למשל: ממתין לאישור לקוח…" />
        </Field>

        {err ? <p className="text-sm text-red-600">{err}</p> : null}
        <div className="flex items-center gap-2">
          <Button type="submit" disabled={busy || uploading}>{busy ? "שומר…" : uploading ? "מעלה…" : "שמירה"}</Button>
          <Button type="button" variant="ghost" onClick={onClose}>ביטול</Button>
        </div>
      </form>

      {preview ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-6" onClick={() => setPreview(null)}>
          <div className="absolute inset-0 bg-black/80" />
          <div className="relative flex max-h-full w-full max-w-3xl flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            {preview.video ? (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video src={preview.src} controls autoPlay className="max-h-[78vh] w-full rounded-xl bg-black" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview.src} alt={preview.name || ""} className="max-h-[78vh] w-full rounded-xl object-contain" />
            )}
            <div className="flex items-center gap-4">
              <a href={preview.kind === "upload" ? `${preview.src}?download=1` : preview.src} target="_blank" rel="noopener noreferrer" className="text-sm text-white/90 hover:underline">
                פתיחה / הורדה
              </a>
              <button type="button" onClick={() => setPreview(null)} className="text-sm text-white/70 hover:text-white">סגירה</button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
