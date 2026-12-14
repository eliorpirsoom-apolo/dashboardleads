"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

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
  date: string; // YYYY-MM-DD
  facebook: boolean;
  instagram: boolean;
  tiktok: boolean;
  caption: string | null;
  media: MediaView[];
}

const MONTHS_FULL = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const PLATFORMS: { key: "facebook" | "instagram" | "tiktok"; label: string; emoji: string }[] = [
  { key: "facebook", label: "פייסבוק", emoji: "📘" },
  { key: "instagram", label: "אינסטגרם", emoji: "📸" },
  { key: "tiktok", label: "טיקטוק", emoji: "🎵" },
];

function dm(date: string): string {
  const p = date.split("-");
  return p.length === 3 ? `${Number(p[2])}.${Number(p[1])}` : date;
}

export default function SocialSharePage({ params }: { params: { token: string } }) {
  const token = params.token;
  const [clientName, setClientName] = useState("");
  const [posts, setPosts] = useState<Post[]>([]);
  const [err, setErr] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [lightbox, setLightbox] = useState<MediaView | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/social/${token}`);
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "שגיאה");
      setClientName(j.client?.name || "");
      setPosts(j.posts || []);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoaded(true);
    }
  }, [token]);
  useEffect(() => {
    load();
  }, [load]);

  // קיבוץ לפי חודש — החדש למעלה (הפוסטים כבר ממוינים יורד מהשרת).
  const months = useMemo(() => {
    const groups: { key: string; label: string; posts: Post[] }[] = [];
    const idx: Record<string, number> = {};
    for (const p of posts) {
      const key = p.date.slice(0, 7); // YYYY-MM
      if (!(key in idx)) {
        const y = Number(key.slice(0, 4));
        const m = Number(key.slice(5, 7));
        idx[key] = groups.length;
        groups.push({ key, label: `${MONTHS_FULL[m - 1] ?? ""} ${y}`, posts: [] });
      }
      groups[idx[key]].posts.push(p);
    }
    return groups;
  }, [posts]);

  if (!loaded) {
    return <div className="flex min-h-screen items-center justify-center bg-[#f6f7fb] text-slate-400">טוען…</div>;
  }
  if (err) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f6f7fb] px-6 text-center text-slate-600">
        <div>
          <h1 className="mb-2 text-2xl font-black tracking-tight text-slate-800">APOLLO<span className="text-cyan-400">ADV</span></h1>
          <p className="text-sm text-slate-400">{err}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb] px-4 py-8 text-slate-700">
      <div className="mx-auto max-w-4xl">
        <header className="mb-7 text-center">
          <h1 className="text-2xl font-black tracking-tight text-slate-800">APOLLO<span className="text-cyan-400">ADV</span></h1>
          <p className="mt-1 text-sm text-slate-500">לוח התוכן{clientName ? ` · ${clientName}` : ""}</p>
        </header>

        {posts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-200 bg-white py-16 text-center text-sm text-slate-400">
            עדיין לא עלה תוכן. נעדכן כאן כל פוסט שמתפרסם.
          </p>
        ) : (
          <div className="flex flex-col gap-8">
            {months.map((g) => (
              <section key={g.key}>
                <h2 className="mb-3 text-lg font-bold text-slate-700">{g.label}</h2>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {g.posts.map((p) => (
                    <article key={p.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                      {p.media.length ? (
                        <div className={`grid gap-0.5 ${p.media.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                          {p.media.slice(0, 4).map((m, i) => (
                            <button
                              key={m.id}
                              onClick={() => setLightbox(m)}
                              className={`relative bg-slate-100 ${p.media.length === 1 ? "h-64" : "h-32"} ${p.media.length === 3 && i === 0 ? "col-span-2" : ""}`}
                              title="הגדלה"
                            >
                              {m.video ? (
                                // eslint-disable-next-line jsx-a11y/media-has-caption
                                <video src={m.src} muted playsInline className="h-full w-full object-cover" />
                              ) : (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={m.src} alt="" className="h-full w-full object-cover" />
                              )}
                              {m.video ? <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-3xl text-white/90">▶</span> : null}
                              {i === 3 && p.media.length > 4 ? (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-lg font-bold text-white">+{p.media.length - 4}</span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <div className="p-3.5">
                        <div className="mb-1.5 flex items-center gap-2">
                          <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-600">{dm(p.date)}</span>
                          <div className="flex items-center gap-1">
                            {PLATFORMS.filter((pl) => p[pl.key]).map((pl) => (
                              <span key={pl.key} className="text-sm" title={pl.label}>{pl.emoji}</span>
                            ))}
                          </div>
                        </div>
                        {p.caption ? <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{p.caption}</p> : null}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}

        <p className="mt-10 text-center text-xs text-slate-400">אפולו פרסום · קישור לצפייה בלבד</p>
      </div>

      {lightbox ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6" onClick={() => setLightbox(null)}>
          <div className="absolute inset-0 bg-black/80" />
          <div className="relative flex max-h-full w-full max-w-3xl flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            {lightbox.video ? (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video src={lightbox.src} controls autoPlay className="max-h-[80vh] w-full rounded-xl bg-black" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={lightbox.src} alt={lightbox.name || ""} className="max-h-[80vh] w-full rounded-xl object-contain" />
            )}
            <button type="button" onClick={() => setLightbox(null)} className="text-sm text-white/70 hover:text-white">סגירה</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
