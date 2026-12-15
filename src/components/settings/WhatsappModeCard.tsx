"use client";

import { useState } from "react";
import { api } from "@/lib/fetcher";
import { Card } from "@/components/ui";
import { useCollapse, CollapseBtn } from "@/components/settings/Collapse";

// מתג מצב ניהול וואטסאפ של הלקוח:
//  "client"  — מופע וואטסאפ ואוטומציות ברמת הלקוח (ברירת מחדל).
//  "project" — פר-פרויקט בלבד: אין מופע ברמת הלקוח, וכל אוטומציה משויכת לפרויקט.
// המתג שומר לשרת ואז מרענן את העמוד כדי שכרטיס האינטגרציות וההודעות האוטומטיות
// ייטענו מחדש במצב הנכון (הסתרה/חובה).
export default function WhatsappModeCard({
  clientId,
  mode,
}: {
  clientId: string;
  mode: "client" | "project";
}) {
  const [collapsed, toggleCollapse] = useCollapse("client-wa-mode");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function setMode(next: "client" | "project") {
    if (next === mode || busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/clients/${clientId}`, {
        method: "PATCH",
        json: { whatsappMode: next },
      });
      // רענון מלא — כל הכרטיסים נטענים מהשרת מחדש במצב החדש.
      window.location.reload();
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }

  const opt = (value: "client" | "project", title: string, desc: string) => {
    const active = mode === value;
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() => setMode(value)}
        className={`flex-1 rounded-xl border p-3 text-right transition disabled:opacity-60 ${
          active
            ? "border-[#3a5bd9] bg-[#3a5bd9]/5 ring-1 ring-[#3a5bd9]"
            : "border-slate-200 bg-white hover:border-slate-300"
        }`}
      >
        <div className="flex items-center gap-2">
          <span
            className={`grid h-4 w-4 place-items-center rounded-full border ${
              active ? "border-[#3a5bd9]" : "border-slate-300"
            }`}
          >
            {active ? <span className="h-2 w-2 rounded-full bg-[#3a5bd9]" /> : null}
          </span>
          <span className="text-sm font-bold text-slate-800">{title}</span>
        </div>
        <p className="mt-1 pe-6 text-[11px] leading-relaxed text-slate-500">{desc}</p>
      </button>
    );
  };

  return (
    <Card>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="text-base font-bold text-slate-800">📲 ניהול וואטסאפ של הלקוח</h3>
        <CollapseBtn collapsed={collapsed} onClick={toggleCollapse} />
      </div>
      {collapsed ? null : (
        <>
          <p className="mb-3 text-xs text-slate-500">
            בוחרים איפה מנוהל הוואטסאפ של הלקוח. המתג משפיע על מופע הוואטסאפ בכרטיס
            האינטגרציות ועל ההודעות האוטומטיות שלמטה.
          </p>
          {error ? <p className="mb-3 text-sm text-red-600">{error}</p> : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            {opt(
              "client",
              "רמת הלקוח",
              "מופע וואטסאפ אחד לכל הלקוח, ואוטומציות שחלות על כל הפרויקטים. מתאים למרבית הלקוחות."
            )}
            {opt(
              "project",
              "פר-פרויקט",
              "אין מופע ברמת הלקוח — כל פרויקט מחבר מופע משלו בעמוד הפרויקט, וכל אוטומציה משויכת לפרויקט."
            )}
          </div>
        </>
      )}
    </Card>
  );
}
