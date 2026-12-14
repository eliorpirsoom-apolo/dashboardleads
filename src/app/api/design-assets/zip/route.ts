import { NextResponse } from "next/server";
import { z } from "zod";
import JSZip from "jszip";
import { prisma } from "@/lib/prisma";
import { handle, requireUser, readJson, ApiError } from "@/lib/api";
import { getObject, putObject, presignDownload, r2Configured } from "@/lib/storage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Body = z.object({
  ids: z.array(z.string().min(1)).min(1).max(100),
  fileName: z.string().max(200).optional(),
});

// POST /api/design-assets/zip — הורדת תוצרים מסומנים כקובץ ZIP אחד.
// משרד, או הלקוח של המשימה (כל הקבצים חייבים להשתייך ללקוח שלו).
export const POST = handle(async (req) => {
  const user = await requireUser();
  const b = Body.parse(await readJson(req));

  const assets = await prisma.designAsset.findMany({
    where: { id: { in: b.ids } },
    include: { designTask: { select: { clientId: true } } },
  });
  if (assets.length === 0) throw new ApiError(404, "לא נמצאו תוצרים");
  if (user.role !== "ADMIN" && assets.some((a) => a.designTask.clientId !== user.clientId)) {
    throw new ApiError(403, "אין הרשאה");
  }

  const zip = new JSZip();
  const usedNames = new Set<string>();
  let added = 0;
  for (const a of assets) {
    if (!a.fileKey) continue;
    try {
      const bytes = await getObject(a.fileKey);
      // שמות כפולים בזיפ — מוסיפים מונה לפני הסיומת.
      let name = a.fileName || `file-${added + 1}`;
      if (usedNames.has(name)) {
        const dot = name.lastIndexOf(".");
        const base = dot > 0 ? name.slice(0, dot) : name;
        const ext = dot > 0 ? name.slice(dot) : "";
        let i = 2;
        while (usedNames.has(`${base} (${i})${ext}`)) i++;
        name = `${base} (${i})${ext}`;
      }
      usedNames.add(name);
      zip.file(name, bytes);
      added++;
    } catch (e) {
      console.error("[assets-zip]", a.id, e);
    }
  }
  if (added === 0) throw new ApiError(502, "לא הצלחנו לקרוא אף קובץ מהאחסון");

  const buf = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
  const fileName = (b.fileName && b.fileName.trim()) || "designs.zip";

  // ב-Vercel יש תקרת-גודל לתגובת פונקציה (~4.5MB) שאינה מוזרמת — ZIP של הרבה
  // תוצרים חורג ממנה והדפדפן מקבל "Failed to fetch". לכן מעלים את ה-ZIP ל-R2
  // ומחזירים URL חתום קצר-מועד, וההורדה מגיעה ישירות מ-R2 (כמו קובץ בודד).
  if (r2Configured()) {
    const key = `tmp/design-zip/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.zip`;
    await putObject(key, buf, "application/zip");
    const url = await presignDownload(key, fileName, 600, "attachment");
    if (url) return NextResponse.json({ url });
  }

  // מקומי (ללא R2) — אין תקרת גודל, מחזירים את הקובץ ישירות.
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
});
