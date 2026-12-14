import crypto from "crypto";
import { NextResponse } from "next/server";
import { presignDownload, readLocalObject } from "@/lib/storage";

// ---------------------------------------------------------------------------
// מדיה של פוסט סושיאל — נשמרת כ-JSON בעמודה SocialPost.mediaUrls.
// שני סוגים מעורבבים באותה רשימה:
//   • upload   — קובץ שהועלה לאחסון שלנו (R2/מקומי), מזוהה ב-key.
//   • external — קישור חיצוני (למשל CDN של פוסט שנמשך אוטומטית מהעמוד).
// הפרסר סובלני: תומך גם בפורמט הישן (מערך מחרוזות של קישורים) וגם באובייקטים.
// ---------------------------------------------------------------------------

export interface MediaItem {
  id: string;
  kind: "upload" | "external";
  name: string | null;
  mime: string | null;
  key?: string; // upload
  url?: string; // external
}

function hashId(s: string): string {
  return crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);
}

export function guessMime(nameOrUrl: string): string | null {
  const m = nameOrUrl.toLowerCase().match(/\.(\w+)(?:\?|#|$)/);
  const ext = m?.[1];
  if (!ext) return null;
  if (["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "svg"].includes(ext)) {
    return `image/${ext === "jpg" ? "jpeg" : ext}`;
  }
  if (["mp4", "mov", "webm", "m4v"].includes(ext)) {
    return `video/${ext === "mov" ? "quicktime" : ext}`;
  }
  return null;
}

export function parseMedia(raw: string | null | undefined): MediaItem[] {
  if (!raw) return [];
  let arr: unknown;
  try {
    arr = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const out: MediaItem[] = [];
  for (const it of arr) {
    if (typeof it === "string") {
      const s = it.trim();
      if (!s) continue;
      out.push({ id: hashId(s), kind: "external", name: null, mime: guessMime(s), url: s });
    } else if (it && typeof it === "object") {
      const o = it as Record<string, unknown>;
      if (o.key) {
        out.push({
          id: String(o.id || hashId(String(o.key))),
          kind: "upload",
          name: o.name ? String(o.name) : null,
          mime: o.mime ? String(o.mime) : null,
          key: String(o.key),
        });
      } else if (o.url) {
        out.push({
          id: String(o.id || hashId(String(o.url))),
          kind: "external",
          name: o.name ? String(o.name) : null,
          mime: o.mime ? String(o.mime) : guessMime(String(o.url)),
          url: String(o.url),
        });
      }
    }
  }
  return out;
}

export function serializeMedia(items: MediaItem[]): string {
  return JSON.stringify(
    items.map((m) =>
      m.kind === "upload"
        ? { id: m.id, key: m.key, name: m.name, mime: m.mime }
        : { id: m.id, url: m.url, name: m.name, mime: m.mime }
    )
  );
}

export function newMediaId(): string {
  return crypto.randomBytes(8).toString("hex");
}

export function isImage(m: { mime: string | null; name: string | null }): boolean {
  if (m.mime?.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(m.name || "");
}

export function isVideo(m: { mime: string | null; name: string | null }): boolean {
  if (m.mime?.startsWith("video/")) return true;
  return /\.(mp4|mov|webm|m4v)$/i.test(m.name || "");
}

// תצוגת מדיה ללקוח — מוסיף src להצגה בדפדפן. serveBase הוא ה-prefix של ה-route
// שמגיש את המדיה (שונה בין צד משרד לקישור הציבורי); upload מוגש דרכו, external
// מצביע ישירות לקישור החיצוני.
export function viewMedia(items: MediaItem[], serveBase: string) {
  return items.map((m) => ({
    id: m.id,
    name: m.name,
    mime: m.mime,
    kind: m.kind,
    image: isImage(m),
    video: isVideo(m),
    src: m.kind === "upload" ? `${serveBase}/${m.id}` : m.url || "",
  }));
}

// הגשת בייטים של פריט מדיה מסוג upload — redirect ל-presigned ב-R2, או stream מקומי.
export async function serveUploadItem(item: MediaItem, download = false): Promise<NextResponse> {
  if (item.kind === "external") {
    if (item.url) return NextResponse.redirect(item.url);
    return NextResponse.json({ error: "מדיה לא נמצאה" }, { status: 404 });
  }
  if (!item.key) return NextResponse.json({ error: "מדיה לא נמצאה" }, { status: 404 });
  const signed = await presignDownload(item.key, item.name || "media", 600, download ? "attachment" : "inline");
  if (signed) return NextResponse.redirect(signed);
  const buf = await readLocalObject(item.key);
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": item.mime || "application/octet-stream",
      "Cache-Control": "private, max-age=120",
      ...(download
        ? { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(item.name || "media")}` }
        : {}),
    },
  });
}
