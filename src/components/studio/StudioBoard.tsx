"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/fetcher";
import { formatDateTime } from "@/lib/format";
import { Button, Card, Chip, Field, Input, Select } from "@/components/ui";
import { Icon } from "@/components/Icon";
import Modal from "@/components/Modal";
import { DateTimeQuarter } from "@/components/DateTimeQuarter";
import { SearchSelect } from "@/components/SearchSelect";
import StudioTaskDrawer from "@/components/studio/StudioTaskDrawer";
import UploadProgress from "@/components/UploadProgress";
import { uploadFileWithProgress, newUploadId, type UploadRow } from "@/lib/uploadWithProgress";
import {
  DESIGN_STATUSES,
  DESIGN_STATUS_LABELS,
  DESIGN_STATUS_COLORS,
  BRIEF_TYPES,
  briefTypeLabel,
  DESIGN_PRIORITIES,
  DESIGN_PRIORITY_COLORS,
} from "@/lib/studio";

interface Opt {
  id: string;
  name: string;
  color?: string | null;
  calendarConnected?: boolean;
}
interface DTask {
  id: string;
  title: string;
  briefType: string;
  priority: string;
  status: string;
  scheduledAt: string | null;
  durationMin: number | null;
  dueAt: string | null;
  gcalState: string;
  gcalError: string | null;
  overdue: boolean;
  round: number;
  groupId: string | null;
  orderIndex: number;
  client: { id: string; name: string; color: string | null } | null;
  designer: { id: string; name: string } | null;
  _count?: { assets: number; feedback: number };
  // תוצרים/קבצים שתאמו את מילת החיפוש (מוחזר רק כשיש q).
  matchedAssets?: { id: string; fileName: string | null; kind: string }[];
}
interface Group {
  id: string;
  name: string;
  color: string | null;
  orderIndex: number;
}

const PRIORITY_COLOR = DESIGN_PRIORITY_COLORS;
// פלטת צבעים לכותרות קבוצות (לפי סדר), אם לא הוגדר צבע.
const GROUP_PALETTE = ["#38bdf8", "#a78bfa", "#34d399", "#f59e0b", "#f472b6", "#22d3ee", "#fb7185", "#84cc16"];

export default function StudioBoard({
  clients,
  designers,
  meId,
}: {
  clients: Opt[];
  designers: Opt[];
  meId?: string | null;
}) {
  const [tasks, setTasks] = useState<DTask[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [designerFilter, setDesignerFilter] = useState("");
  const [clientFilter, setClientFilter] = useState(""); // סינון-לקוח גלובלי — חל על כל הלשוניות
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<"lanes" | "table" | "qc" | "completed">("lanes");
  const [groups, setGroups] = useState<Group[]>([]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null); // `${groupKey}:${taskId|"end"}`
  const [dragGroupId, setDragGroupId] = useState<string | null>(null); // גרירת בלוק-קבוצה
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  // גרירת שורה מתחילה רק מהידית ⠿: ref סינכרוני (בלי רינדור-מחדש) — כך זה
  // עובד גם בטבלאות ענק שבהן עדכון state איטי מתנועת העכבר.
  const dragFromHandle = useRef<string | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [moveMenuId, setMoveMenuId] = useState<string | null>(null); // תפריט "העברה אל…" פתוח
  useEffect(() => {
    if (!moveMenuId) return;
    const close = () => setMoveMenuId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [moveMenuId]);
  useEffect(() => {
    const clear = () => { dragFromHandle.current = null; };
    window.addEventListener("mouseup", clear);
    return () => window.removeEventListener("mouseup", clear);
  }, []);
  // גלילה אוטומטית רציפה בזמן גרירה (כרום לא גולל לבד): dragover רק מעדכן את
  // מיקום הסמן, ולולאת rAF גוללת ברציפות — גם כשהעכבר עומד במקום על השוליים.
  useEffect(() => {
    if (!dragId && !dragGroupId) return;
    let y = -1;
    let raf = 0;
    const onDragOver = (e: DragEvent) => { y = e.clientY; };
    const tick = () => {
      const margin = 110;
      if (y >= 0) {
        if (y < margin) window.scrollBy(0, -Math.ceil((margin - y) / 4));
        else if (window.innerHeight - y < margin) window.scrollBy(0, Math.ceil((margin - (window.innerHeight - y)) / 4));
      }
      raf = requestAnimationFrame(tick);
    };
    document.addEventListener("dragover", onDragOver);
    raf = requestAnimationFrame(tick);
    return () => {
      document.removeEventListener("dragover", onDragOver);
      cancelAnimationFrame(raf);
    };
  }, [dragId, dragGroupId]);
  const [createGroupId, setCreateGroupId] = useState<string | null>(null); // קבוצה מוגדרת-מראש בבריף חדש
  // חיפוש חופשי במשימות ובתוצרים — מבוצע בשרת אחרי השהיה קצרה בהקלדה.
  const [search, setSearch] = useState("");
  const [searchQ, setSearchQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearchQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    params.set("active", "1"); // לוח העבודה מציג משימות פעילות; "אושר/הושלם" עובר ל״הושלמו״
    if (designerFilter) params.set("designerId", designerFilter);
    if (clientFilter) params.set("clientId", clientFilter);
    if (searchQ) params.set("q", searchQ);
    const qs = params.toString();
    const d = await api<{ tasks: DTask[] }>(`/api/design-tasks${qs ? `?${qs}` : ""}`);
    setTasks(d.tasks);
  }, [designerFilter, clientFilter, searchQ]);

  const loadGroups = useCallback(async () => {
    const d = await api<{ groups: Group[] }>("/api/design-groups");
    setGroups(d.groups);
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    loadGroups();
  }, [loadGroups]);
  // קישור עומק מהתראת תיוג: /admin/studio?task=<id> פותח את המשימה ישירות.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("task");
    if (id) setOpenId(id);
  }, []);

  async function patch(id: string, data: Record<string, unknown>) {
    await api(`/api/design-tasks/${id}`, { method: "PATCH", json: data });
    load();
  }
  async function del(id: string) {
    if (!confirm("למחוק את משימת העיצוב?")) return;
    await api(`/api/design-tasks/${id}`, { method: "DELETE" });
    load();
  }
  // סגירה מרוכזת — שינוי סטטוס לכל המשימות המוצגות (כשמסונן לפי לקוח). רץ
  // ברצף כדי לא להציף את השרת/היומן. משמש את המעצב/ת לסגור לקוח בבת אחת.
  const [bulkBusy, setBulkBusy] = useState(false);
  async function bulkStatus(status: string) {
    const ids = tasks.map((t) => t.id);
    if (ids.length === 0 || bulkBusy) return;
    if (!confirm(`לשנות את הסטטוס של ${ids.length} המשימות המוצגות ל״${DESIGN_STATUS_LABELS[status]}״?`)) return;
    setBulkBusy(true);
    try {
      for (const id of ids) {
        await api(`/api/design-tasks/${id}`, { method: "PATCH", json: { status } }).catch(() => {});
      }
    } finally {
      setBulkBusy(false);
      load();
    }
  }

  async function addGroup() {
    const name = prompt("שם הקבוצה החדשה:");
    if (!name?.trim()) return;
    await api("/api/design-groups", { method: "POST", json: { name: name.trim() } });
    loadGroups();
  }
  async function renameGroup(g: Group) {
    const name = prompt("שם הקבוצה:", g.name);
    if (!name?.trim() || name.trim() === g.name) return;
    await api(`/api/design-groups/${g.id}`, { method: "PATCH", json: { name: name.trim() } });
    loadGroups();
  }
  async function deleteGroup(g: Group) {
    if (!confirm(`למחוק את הקבוצה ״${g.name}״? המשימות יעברו ל״ללא קבוצה״ (לא יימחקו).`)) return;
    await api(`/api/design-groups/${g.id}`, { method: "DELETE" });
    await loadGroups();
    load();
  }

  const groupIds = new Set(groups.map((g) => g.id));
  const effGroup = (t: DTask): string | null => (t.groupId && groupIds.has(t.groupId) ? t.groupId : null);
  const byOrder = (a: DTask, b: DTask) => a.orderIndex - b.orderIndex || (a.title < b.title ? -1 : 1);
  // מיון בלחיצה על כותרת עמודה: לפי סטטוס (סדר שלבי העבודה) או לפי מועד בלו"ז.
  const [statusSort, setStatusSort] = useState(false);
  const [timeSort, setTimeSort] = useState(false);
  const bySort = (a: DTask, b: DTask) =>
    statusSort
      ? DESIGN_STATUSES.indexOf(a.status as any) - DESIGN_STATUSES.indexOf(b.status as any) || byOrder(a, b)
      : timeSort
        ? (a.scheduledAt || "z").localeCompare(b.scheduledAt || "z") || byOrder(a, b)
        : byOrder(a, b);
  // גרירה מושבתת בזמן סינון/מיון/חיפוש (שלא לשבש סדר של פריטים מוסתרים)
  const dndEnabled = !designerFilter && !statusSort && !timeSort && !searchQ;

  // משכי עבודה לבחירה — חצי שעה עד יום עבודה.
  const DURATIONS: { v: number; l: string }[] = [
    { v: 30, l: "חצי שעה" },
    { v: 60, l: "שעה" },
    { v: 90, l: "שעה וחצי" },
    { v: 120, l: "שעתיים" },
    { v: 180, l: "3 שעות" },
    { v: 240, l: "4 שעות" },
    { v: 300, l: "5 שעות" },
    { v: 360, l: "6 שעות" },
    { v: 480, l: "8 שעות" },
  ];

  async function handleGroupDrop(targetGroupId: string) {
    const id = dragGroupId;
    setDragGroupId(null);
    setDragOverGroupId(null);
    if (!id || !dndEnabled || id === targetGroupId) return;
    const order = groups.map((g) => g.id).filter((x) => x !== id);
    const idx = order.indexOf(targetGroupId);
    const at = idx < 0 ? order.length : idx;
    const newOrder = [...order.slice(0, at), id, ...order.slice(at)];
    try {
      await api("/api/design-groups/reorder", { method: "POST", json: { groupIds: newOrder } });
    } finally {
      loadGroups();
    }
  }

  function openCreateInGroup(groupId: string | null) {
    setCreateGroupId(groupId);
    setShowCreate(true);
  }

  // הזזת משימה לקבוצה (לפני משימה מסוימת, או null=לסוף). משמש גם את הגרירה
  // וגם את תפריט "העברה אל…" — שעובד תמיד, בלי תלות במנגנון הגרירה של הדפדפן.
  async function moveTask(id: string, targetGroupId: string | null, beforeTaskId: string | null) {
    const current = tasks.filter((t) => effGroup(t) === targetGroupId).sort(byOrder);
    const without = current.filter((t) => t.id !== id);
    const foundIdx = beforeTaskId ? without.findIndex((t) => t.id === beforeTaskId) : -1;
    const idx = beforeTaskId && foundIdx >= 0 ? foundIdx : without.length;
    const newOrder = [...without.slice(0, idx).map((t) => t.id), id, ...without.slice(idx).map((t) => t.id)];
    try {
      await api("/api/design-tasks/reorder", { method: "POST", json: { groupId: targetGroupId, taskIds: newOrder } });
    } finally {
      load();
    }
  }

  async function handleDrop(targetGroupId: string | null, beforeTaskId: string | null) {
    const id = dragId;
    setDragId(null);
    setDragOver(null);
    if (!id || !dndEnabled) return;
    await moveTask(id, targetGroupId, beforeTaskId);
  }
  // שחרור משימה נגררת על צ'יפ מעצב/ת בסרגל הצף → שיוך המשימה אליו/ה.
  async function reassignDragged(designerId: string | null) {
    const id = dragId;
    setDragId(null);
    setDragOver(null);
    if (!id || !dndEnabled) return;
    await patch(id, { designerId });
  }
  function toLocalInput(iso: string | null): string {
    if (!iso) return "";
    const d = new Date(iso);
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 16);
  }
  const selCls =
    "w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700";

  // מעצבות שיש להן משימות משויכות אך יומן ה-Google שלהן לא מחובר — הלו"ז לא יסתנכרן.
  const assignedIds = new Set(tasks.map((t) => t.designer?.id).filter(Boolean) as string[]);
  const unlinked = designers.filter(
    (d) => assignedIds.has(d.id) && d.calendarConnected === false
  );

  const gidOf = (key: string): string | null => (key === "none" ? null : key);
  const sections = [
    ...groups.map((g, i) => ({
      key: g.id,
      group: g as Group | null,
      color: g.color || GROUP_PALETTE[i % GROUP_PALETTE.length],
      items: tasks.filter((t) => effGroup(t) === g.id).sort(bySort),
    })),
    { key: "none", group: null as Group | null, color: "#64748b", items: tasks.filter((t) => effGroup(t) === null).sort(bySort) },
  ];

  // 11 עמודות בפריסה קבועה — כל בלוקי הקבוצות מיושרים לאותו גריד, בלי גלילה
  // אופקית נפרדת פר-קבוצה. העמודה הראשונה (משימה) גמישה וסופגת את השאר.
  // רוחבי העמודות ניתנים לשינוי בגרירת הידית שבקצה כל כותרת (כמו באקסל) ונשמרים מקומית.
  const COLS = 12;
  // גרסת המפתח (v2) מאפסת רוחבים שמורים כשברירות המחדל מכווננות מחדש.
  const COL_WIDTHS_KEY = "studio-col-widths-v6";
  // כל 11 העמודות ברוחב קבוע וניתן לגרירה (כולל "משימה"); עמודת-מילוי ריקה בסוף סופגת את שאר המסך.
  // v6: "משימה" 240→300 (+25%); v5: תזמון/דדליין הורחבו לזוג תאריך+שעה (DateTimeQuarter).
  const DEFAULT_COL_WIDTHS = [300, 104, 124, 100, 118, 196, 76, 44, 196, 84, 36];
  const [colW, setColW] = useState<number[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const s = JSON.parse(localStorage.getItem(COL_WIDTHS_KEY) || "null");
        if (Array.isArray(s) && s.length === DEFAULT_COL_WIDTHS.length && s.every((n) => Number.isFinite(n))) return s;
      } catch {
        /* ברירת מחדל */
      }
    }
    return DEFAULT_COL_WIDTHS;
  });
  const resizeRef = useRef<{ idx: number; startX: number; startW: number } | null>(null);
  function startResize(idx: number, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    resizeRef.current = { idx, startX: e.clientX, startW: colW[idx] };
    const onMove = (ev: MouseEvent) => {
      const r = resizeRef.current;
      if (!r) return;
      // RTL: גרירה שמאלה מרחיבה את העמודה.
      const delta = r.startX - ev.clientX;
      setColW((prev) => {
        const next = [...prev];
        next[r.idx] = Math.min(440, Math.max(40, r.startW + delta));
        return next;
      });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      resizeRef.current = null;
      setColW((prev) => {
        try {
          localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(prev));
        } catch {
          /* לא קריטי */
        }
        return prev;
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }
  // ידית שינוי-רוחב בקצה השמאלי של כותרת (i = אינדקס בעמודות 0..9 של colW).
  const Resizer = ({ i }: { i: number }) => (
    <span
      onMouseDown={(e) => startResize(i, e)}
      onClick={(e) => e.stopPropagation()}
      title="גרירה לשינוי רוחב העמודה"
      className="absolute left-0 top-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-[#3a5bd9]/40"
    />
  );
  const colGroup = (
    <colgroup>
      {colW.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
      <col /> {/* עמודת מילוי — סופגת את שארית הרוחב */}
    </colgroup>
  );

  const renderTaskRow = (t: DTask, groupKey: string) => (
    <tr
      key={t.id}
      // השורה תמיד draggable, אבל dragstart מתקבל רק אם התחיל מהידית ⠿ —
      // בדיקה סינכרונית מול ref, בלי מרוץ נגד רינדור של React.
      draggable={dndEnabled}
      onDragStart={(e) => {
        if (dragFromHandle.current !== t.id) { e.preventDefault(); return; }
        setDragId(t.id);
      }}
      onDragEnd={() => { setDragId(null); setDragOver(null); dragFromHandle.current = null; }}
      onDragOver={(e) => { if (!dndEnabled || !dragId) return; e.preventDefault(); setDragOver(`${groupKey}:${t.id}`); }}
      onDrop={(e) => { if (!dndEnabled || !dragId) return; e.preventDefault(); handleDrop(gidOf(groupKey), t.id); }}
      className={`border-b border-slate-100 align-middle hover:bg-slate-50 ${dragId === t.id ? "opacity-40" : ""} ${dragOver === `${groupKey}:${t.id}` ? "border-t-2 border-t-cyan-400" : ""}`}
    >
      <td className="px-3 py-2">
        <div className="group/title flex min-w-0 items-center gap-2">
          {dndEnabled ? (
            <span
              onMouseDown={() => { dragFromHandle.current = t.id; }}
              className="shrink-0 cursor-grab select-none text-slate-400 transition hover:text-[#3a5bd9]"
              title="גרירה — בתוך הקבוצה או לקבוצה אחרת"
            >
              ⠿
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            {editingTitleId === t.id ? (
              <input
                autoFocus
                defaultValue={t.title}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  else if (e.key === "Escape") { setEditingTitleId(null); }
                }}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  setEditingTitleId(null);
                  if (v && v !== t.title) patch(t.id, { title: v });
                }}
                className="w-full rounded-lg border border-[#3a5bd9] bg-white px-2 py-1 text-sm font-medium text-slate-800 focus:outline-none"
              />
            ) : (
              <span className="flex items-center gap-1">
                <button
                  onClick={() => setOpenId(t.id)}
                  title={t.title}
                  className="block max-w-full truncate text-right font-medium text-slate-800 hover:text-[#3a5bd9]"
                >
                  {t.title}
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); setEditingTitleId(t.id); }}
                  title="שינוי שם מהיר"
                  className="shrink-0 rounded p-0.5 text-slate-300 opacity-0 transition group-hover/title:opacity-100 hover:text-[#3a5bd9]"
                >
                  <Icon name="edit" className="h-3 w-3" />
                </button>
              </span>
            )}
            {t.matchedAssets && t.matchedAssets.length > 0 ? (
              <div className="mt-1 flex flex-wrap gap-1">
                {t.matchedAssets.map((a) => (
                  <a
                    key={a.id}
                    href={`/api/design-assets/${a.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    title={`${a.kind === "reference" ? "רפרנס" : a.kind === "feedback" ? "קובץ משוב" : "תוצר"} — פתיחה בטאב חדש`}
                    className="max-w-[220px] truncate rounded-full border border-[#3a5bd9]/30 bg-[#3a5bd9]/5 px-2 py-0.5 text-[11px] text-[#3a5bd9] hover:bg-[#3a5bd9]/10"
                  >
                    📎 {a.fileName || "קובץ"}
                  </a>
                ))}
              </div>
            ) : null}
            {t.overdue || t.round > 1 ? (
              <div className="mt-1 flex gap-1">
                {t.overdue ? <Chip color="#f87171">באיחור</Chip> : null}
                {t.round > 1 ? <Chip color="#f97316">סבב {t.round}</Chip> : null}
              </div>
            ) : null}
          </div>
        </div>
      </td>
      <td className="px-2 py-2">
        {t.client ? (
          <span
            className="block max-w-full truncate rounded-full px-2 py-0.5 text-center text-[11px] font-medium"
            title={t.client.name}
            style={{ color: t.client.color ?? "#64748b", backgroundColor: `${t.client.color ?? "#64748b"}1a` }}
          >
            {t.client.name}
          </span>
        ) : (
          <span className="block text-center text-slate-400">—</span>
        )}
      </td>
      <td className="px-2 py-2">
        <select
          value={t.status}
          onChange={(e) => patch(t.id, { status: e.target.value })}
          className={`${selCls} font-medium`}
          style={{
            borderColor: DESIGN_STATUS_COLORS[t.status],
            color: DESIGN_STATUS_COLORS[t.status],
            backgroundColor: `${DESIGN_STATUS_COLORS[t.status]}14`,
          }}
        >
          {DESIGN_STATUSES.map((s) => (
            <option key={s} value={s} style={{ color: "#0f172a" }}>
              {s === "scheduled" && t.status === "scheduled" && t.gcalState === "synced"
                ? "תוזמנה בלוז ✓"
                : DESIGN_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </td>
      <td className="px-2 py-2">
        <select
          value={t.priority}
          onChange={(e) => patch(t.id, { priority: e.target.value })}
          className={`${selCls} font-medium`}
          style={{
            borderColor: PRIORITY_COLOR[t.priority],
            color: PRIORITY_COLOR[t.priority],
            backgroundColor: `${PRIORITY_COLOR[t.priority]}14`,
          }}
        >
          {DESIGN_PRIORITIES.map((p) => (
            <option key={p.value} value={p.value} style={{ color: "#0f172a" }}>{p.label}</option>
          ))}
        </select>
      </td>
      <td className="px-2 py-2">
        <select value={t.designer?.id ?? ""} onChange={(e) => patch(t.id, { designerId: e.target.value || null })} className={selCls}>
          <option value="">— לא משויך —</option>
          {designers.map((d) => (<option key={d.id} value={d.id}>{d.name}</option>))}
        </select>
      </td>
      <td className="px-2 py-2">
        <DateTimeQuarter value={toLocalInput(t.scheduledAt)}
          onChange={(v) => patch(t.id, { scheduledAt: v ? new Date(v).toISOString() : null })}
          className={selCls} />
      </td>
      <td className="px-2 py-2">
        <select
          value={t.durationMin ?? 60}
          onChange={(e) => patch(t.id, { durationMin: Number(e.target.value) })}
          className={selCls}
          title="משך העבודה — קובע את אורך האירוע ביומן המעצב/ת"
        >
          {DURATIONS.map((d) => (<option key={d.v} value={d.v}>{d.l}</option>))}
        </select>
      </td>
      <td className="px-1 py-2 text-center">
        {!t.designer || !t.scheduledAt ? (
          <span className="text-xs text-slate-300" title="אין מעצב/ת או מועד — אין מה לתזמן ביומן">—</span>
        ) : t.gcalState === "synced" ? (
          <span title="המשימה ביומן ה-Google של המעצב/ת (אומת)">🟢</span>
        ) : t.gcalState === "blocked" ? (
          <span title={t.gcalError ?? "לא ניתן לתזמן ביומן"}>🔴</span>
        ) : (
          <span title={t.gcalError ?? "ממתין לסנכרון ליומן — ינוסה שוב אוטומטית תוך דקות"}>🟡</span>
        )}
      </td>
      <td className="px-2 py-2">
        <DateTimeQuarter value={toLocalInput(t.dueAt)}
          onChange={(v) => patch(t.id, { dueAt: v ? new Date(v).toISOString() : null })}
          className={selCls} />
      </td>
      <td className="truncate px-2 py-2 text-xs text-slate-600">{briefTypeLabel(t.briefType)}</td>
      <td className="px-3 py-2 text-left">
        <span className="relative inline-flex items-center gap-1">
          <button
            onClick={(e) => { e.stopPropagation(); setMoveMenuId(moveMenuId === t.id ? null : t.id); }}
            title="העברה לקבוצה אחרת"
            className="select-none text-slate-500 transition hover:text-[#3a5bd9]"
          >
            ⇄
          </button>
          <button onClick={() => del(t.id)} title="מחיקה" className="text-slate-600 transition hover:text-rose-400">
            <Icon name="trash" className="h-4 w-4" />
          </button>
          {moveMenuId === t.id ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute left-0 top-6 z-[60] min-w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
            >
              <p className="px-3 py-1 text-[10px] font-bold text-slate-400">העברה אל…</p>
              {sections
                .filter((s) => s.key !== groupKey)
                .map((s) => (
                  <button
                    key={s.key}
                    onClick={() => { setMoveMenuId(null); moveTask(t.id, gidOf(s.key), s.items[0]?.id ?? null); }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-right text-xs text-slate-700 transition hover:bg-[#3a5bd9]/10 hover:text-[#3a5bd9]"
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                    {s.group ? s.group.name : "ללא קבוצה"}
                  </button>
                ))}
            </div>
          ) : null}
        </span>
      </td>
      <td className="px-0 py-2"></td>
    </tr>
  );

  // שורת כותרות-העמודות (חוזרת בכל בלוק-קבוצה, כמו במאנדיי).
  const columnsHead = (
    <thead>
      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs text-slate-500">
        <th className="relative px-3 py-2 text-right font-medium">משימה<Resizer i={0} /></th>
        <th className="relative px-2 py-2 text-right font-medium">לקוח<Resizer i={1} /></th>
        <th className="relative px-2 py-2 text-right font-medium">
          <button
            type="button"
            onClick={() => { setStatusSort((v) => !v); setTimeSort(false); }}
            className={`flex items-center gap-1 transition ${statusSort ? "font-bold text-[#3a5bd9]" : "hover:text-slate-700"}`}
            title={statusSort ? "ביטול מיון לפי סטטוס (חזרה לסדר הידני)" : "מיון לפי סטטוס"}
          >
            סטטוס {statusSort ? "↓" : "⇅"}
          </button>
          <Resizer i={2} />
        </th>
        <th className="relative px-2 py-2 text-right font-medium">עדיפות<Resizer i={3} /></th>
        <th className="relative px-2 py-2 text-right font-medium">מעצב/ת<Resizer i={4} /></th>
        <th className="relative px-2 py-2 text-right font-medium">
          <button
            type="button"
            onClick={() => { setTimeSort((v) => !v); setStatusSort(false); }}
            className={`flex items-center gap-1 transition ${timeSort ? "font-bold text-[#3a5bd9]" : "hover:text-slate-700"}`}
            title={timeSort ? "ביטול מיון כרונולוגי (חזרה לסדר הידני)" : "מיון כרונולוגי לפי מועד בלו״ז"}
          >
            מתוזמן ללו״ז {timeSort ? "↓" : "⇅"}
          </button>
          <Resizer i={5} />
        </th>
        <th className="relative px-2 py-2 text-right font-medium">משך<Resizer i={6} /></th>
        <th className="relative px-1 py-2 text-center font-medium" title="האם המשימה נמצאת בפועל ביומן ה-Google של המעצב/ת">בלוז<Resizer i={7} /></th>
        <th className="relative px-2 py-2 text-right font-medium">דדליין<Resizer i={8} /></th>
        <th className="relative px-2 py-2 text-right font-medium">סוג<Resizer i={9} /></th>
        <th className="relative px-1 py-2"><Resizer i={10} /></th>
        <th className="px-0 py-2"></th>
      </tr>
    </thead>
  );

  // בלוק-קבוצה עצמאי: כותרת + טבלה משלו (עמודות משלו), ניתן לכיווץ ולגרירה.
  const renderGroupBlock = (sec: { key: string; group: Group | null; color: string; items: DTask[] }) => {
    const isCollapsed = !!collapsed[sec.key];
    const isGroup = !!sec.group;
    return (
      <Card key={sec.key} className="!p-0 overflow-hidden">
        <div
          draggable={isGroup && dndEnabled}
          onDragStart={isGroup ? () => setDragGroupId(sec.group!.id) : undefined}
          onDragEnd={() => { setDragGroupId(null); setDragOverGroupId(null); }}
          onDragOver={(e) => {
            // כותרת קבוצה מקבלת גם גרירת קבוצות (סידור בלוקים) וגם גרירת משימות (העברה לראש הקבוצה).
            if (dragGroupId && isGroup) { e.preventDefault(); setDragOverGroupId(sec.group!.id); }
            else if (dragId) { e.preventDefault(); setDragOver(`${sec.key}:top`); }
          }}
          onDrop={(e) => {
            if (dragGroupId && isGroup) { e.preventDefault(); handleGroupDrop(sec.group!.id); }
            else if (dragId) { e.preventDefault(); handleDrop(gidOf(sec.key), sec.items[0]?.id ?? null); }
          }}
          onDragLeave={() => setDragOver((v) => (v === `${sec.key}:top` ? null : v))}
          className={`flex items-center gap-2 px-3 py-2.5 ${dragOverGroupId === sec.group?.id || dragOver === `${sec.key}:top` ? "bg-cyan-500/10" : ""} ${dragGroupId === sec.group?.id ? "opacity-40" : ""}`}
          style={{ boxShadow: `inset 4px 0 0 ${sec.color}` }}
        >
          {isGroup && dndEnabled ? <span className="cursor-grab select-none text-slate-600" title="גרירת קבוצה">⠿</span> : null}
          <button onClick={() => setCollapsed((p) => ({ ...p, [sec.key]: !p[sec.key] }))} className="text-slate-400 hover:text-slate-900">
            {isCollapsed ? "▸" : "▾"}
          </button>
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: sec.color }} />
          <span className="font-bold text-slate-800">{sec.group ? sec.group.name : "ללא קבוצה"}</span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-400">{sec.items.length}</span>
          <span className="mr-auto flex items-center gap-3">
            <button onClick={() => openCreateInGroup(gidOf(sec.key))} title="הוספת משימה לקבוצה" className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-700">
              <Icon name="plus" className="h-3.5 w-3.5" /> משימה
            </button>
            {isGroup ? (
              <>
                <button onClick={() => renameGroup(sec.group!)} title="שינוי שם" className="text-slate-500 hover:text-cyan-700"><Icon name="edit" className="h-3.5 w-3.5" /></button>
                <button onClick={() => deleteGroup(sec.group!)} title="מחיקת קבוצה" className="text-slate-500 hover:text-rose-400"><Icon name="trash" className="h-3.5 w-3.5" /></button>
              </>
            ) : null}
          </span>
        </div>
        {!isCollapsed ? (
          <div className="border-t border-slate-200">
            <table className="w-full table-fixed text-right text-sm">
              {colGroup}
              {columnsHead}
              <tbody>
                {sec.items.map((t) => renderTaskRow(t, sec.key))}
                {dndEnabled && dragId ? (
                  <tr
                    onDragOver={(e) => { if (dragGroupId) return; e.preventDefault(); setDragOver(`${sec.key}:end`); }}
                    onDrop={(e) => { if (dragGroupId) return; e.preventDefault(); handleDrop(gidOf(sec.key), null); }}
                  >
                    <td colSpan={COLS} className={`px-3 py-2 text-center text-[11px] ${dragOver === `${sec.key}:end` ? "bg-cyan-500/10 text-cyan-700" : "text-slate-500"}`}>
                      גררו לכאן להוספה לקבוצה
                    </td>
                  </tr>
                ) : sec.items.length === 0 ? (
                  <tr><td colSpan={COLS} className="px-3 py-3 text-center text-[11px] text-slate-500">אין משימות בקבוצה</td></tr>
                ) : null}
                <tr>
                  <td colSpan={COLS} className="border-t border-slate-100 px-3 py-1.5">
                    <QuickAddTask
                      groupId={gidOf(sec.key)}
                      clients={clients}
                      onAdded={load}
                      onFullBrief={() => openCreateInGroup(gidOf(sec.key))}
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => openCreateInGroup(null)}>
          <Icon name="plus" className="h-4 w-4" />
          בריף חדש
        </Button>
        <select
          value={designerFilter}
          onChange={(e) => setDesignerFilter(e.target.value)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
        >
          <option value="">כל המעצבים</option>
          {designers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        {/* סינון-לקוח גלובלי — חל על כל הלשוניות (מסלולים/קבוצות/בקרת איכות/הושלמו) */}
        <div className="w-56 max-w-full">
          <SearchSelect
            value={clientFilter}
            onChange={(id) => setClientFilter(id)}
            options={clients}
            placeholder="🏢 כל הלקוחות"
          />
        </div>
        <div className="relative w-72 max-w-full">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setSearch(""); }}
            placeholder="🔍 חיפוש משימות ותוצרים…"
            title="מחפש בכותרת, בבריף, במפרט, בלקוח, במעצב/ת, בקבוצה — וגם בשמות הקבצים של התוצרים"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 pl-8 text-sm text-slate-700 placeholder-slate-400 focus:border-[#3a5bd9] focus:outline-none"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              title="ניקוי חיפוש"
              className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              ✕
            </button>
          ) : null}
        </div>
        {searchQ ? (
          <span className="rounded-full bg-[#3a5bd9]/10 px-2.5 py-1 text-xs font-medium text-[#3a5bd9]">
            {tasks.length === 0 ? "לא נמצאו תוצאות" : `${tasks.length} תוצאות`}
          </span>
        ) : null}
        <div className="mr-auto flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
          <button
            onClick={() => setView("lanes")}
            className={`rounded px-2.5 py-1 ${view === "lanes" ? "bg-[#3a5bd9] text-white" : "text-slate-500 hover:text-slate-700"}`}
            title="מסלול עבודה לכל מעצב/ת, לפי שבוע"
          >
            מסלולים
          </button>
          <button
            onClick={() => setView("table")}
            className={`rounded px-2.5 py-1 ${view === "table" ? "bg-[#3a5bd9] text-white" : "text-slate-500 hover:text-slate-700"}`}
            title="לוח הקבוצות (כמו Monday)"
          >
            קבוצות
          </button>
          <button
            onClick={() => setView("qc")}
            className={`rounded px-2.5 py-1 ${view === "qc" ? "bg-[#3a5bd9] text-white" : "text-slate-500 hover:text-slate-700"}`}
            title="משימות שנכנסו לבקרת איכות — אישור או החזרה לתיקונים"
          >
            בקרת איכות
          </button>
          <button
            onClick={() => setView("completed")}
            className={`rounded px-2.5 py-1 ${view === "completed" ? "bg-[#3a5bd9] text-white" : "text-slate-500 hover:text-slate-700"}`}
            title="ארכיון משימות שאושרו + התוצרים"
          >
            הושלמו
          </button>
        </div>
      </div>

      {unlinked.length > 0 ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-800">
          ⚠️ יומן Google לא מחובר עבור: <b>{unlinked.map((d) => d.name).join(", ")}</b>. התזמון יופיע
          בלו״ז המערכת, אך לא יסתנכרן ליומן ה-Google שלהן. לחיבור — כל מעצב/ת מתחבר/ת פעם אחת דרך ״הגדרות ← יומן Google״.
        </div>
      ) : null}

      {/* סגירה מרוכזת ללקוח — מופיע כשמסונן לפי לקוח בלוח הפעיל (מסלולים/קבוצות) */}
      {clientFilter && (view === "lanes" || view === "table") && tasks.length > 0 ? (
        <BulkStatusBar
          count={tasks.length}
          clientName={clients.find((c) => c.id === clientFilter)?.name ?? ""}
          busy={bulkBusy}
          onApply={bulkStatus}
        />
      ) : null}

      {view === "table" ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">
              {dndEnabled
                ? "גררו משימות ⠿ בתוך/בין קבוצות · גררו כותרת קבוצה ⠿ לשינוי סדר הבלוקים"
                : searchQ
                  ? "חיפוש פעיל — מוצגות רק משימות תואמות (כולל משימות שתוצר שלהן תאם); נקו את החיפוש כדי לגרור ולסדר"
                  : "בטלו סינון מעצב/ת כדי לגרור ולסדר"}
            </p>
            <Button size="sm" variant="ghost" onClick={addGroup} className="!border-slate-300 !text-slate-600 hover:!border-[#3a5bd9] hover:!text-[#3a5bd9]">
              <Icon name="plus" className="h-4 w-4" />
              קבוצה חדשה
            </Button>
          </div>
          {tasks.length === 0 && groups.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-sm text-slate-600">אין משימות עיצוב עדיין. לחצו על ״בריף חדש״ או ״קבוצה חדשה״.</p>
            </Card>
          ) : null}
          {/* סרגל העברה צף: מופיע בזמן גרירת משימה — כל הקבוצות כיעדי שחרור,
              כך שגם מהטבלה התחתונה לא צריך לגלול כדי להגיע ליעד. */}
          {dragId ? (
            <div className="pointer-events-none fixed inset-x-0 top-2 z-[80] flex justify-center">
              <div className="pointer-events-auto flex max-w-[90vw] flex-wrap items-center justify-center gap-1.5 rounded-2xl border border-[#3a5bd9]/30 bg-white/95 px-3 py-2 shadow-xl backdrop-blur">
                <span className="text-[11px] font-medium text-slate-500">שחררו כאן להעברה אל:</span>
                {sections.map((sec) => (
                  <span
                    key={sec.key}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(`bar:${sec.key}`); }}
                    onDragLeave={() => setDragOver((v) => (v === `bar:${sec.key}` ? null : v))}
                    onDrop={(e) => { e.preventDefault(); handleDrop(gidOf(sec.key), sec.items[0]?.id ?? null); }}
                    className={`cursor-copy rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      dragOver === `bar:${sec.key}` ? "scale-110 bg-[#3a5bd9] text-white" : "bg-white text-slate-700"
                    }`}
                    style={{ borderColor: sec.color }}
                  >
                    {sec.group ? sec.group.name : "ללא קבוצה"}
                  </span>
                ))}
                {/* שיוך למעצב/ת תוך כדי גרירה — שחרור על הצ'יפ משייך את המשימה */}
                <span className="mx-1 h-4 w-px bg-slate-200" />
                <span className="text-[11px] font-medium text-slate-500">או למעצב/ת:</span>
                {[...designers.map((d) => ({ id: d.id, name: d.name })), { id: "", name: "לא משויך" }].map((d) => (
                  <span
                    key={d.id || "none"}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(`des:${d.id}`); }}
                    onDragLeave={() => setDragOver((v) => (v === `des:${d.id}` ? null : v))}
                    onDrop={(e) => { e.preventDefault(); reassignDragged(d.id || null); }}
                    className={`cursor-copy rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                      dragOver === `des:${d.id}` ? "scale-110 bg-emerald-600 text-white" : "bg-white text-slate-700"
                    }`}
                    style={{ borderColor: "#34d399" }}
                  >
                    👤 {d.name}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {/* מיכל גלילה אחד לכל הבלוקים — כל הקבוצות מיושרות לאותו גריד עמודות.
              הרוחב המינימלי גדל עם הרחבת עמודות (כמו באקסל) כדי שעמודת המשימה לא תימחץ. */}
          <div className="overflow-x-auto pb-1">
            <div className="flex flex-col gap-3" style={{ minWidth: 24 + colW.reduce((a, b) => a + b, 0) }}>
              {searchQ && tasks.length === 0 ? (
                <Card>
                  <p className="py-8 text-center text-sm text-slate-600">
                    לא נמצאו משימות או תוצרים עבור ״{searchQ}״.
                  </p>
                </Card>
              ) : null}
              {sections.map((sec) => {
                // מציגים את "ללא קבוצה" רק אם יש בו משימות או שאין קבוצות כלל.
                if (sec.key === "none" && sec.items.length === 0 && groups.length > 0) return null;
                // בחיפוש — קבוצות בלי תוצאות מוסתרות, שהתוצאות יהיו מרוכזות.
                if (searchQ && sec.items.length === 0) return null;
                return <Fragment key={sec.key}>{renderGroupBlock(sec)}</Fragment>;
              })}
            </div>
          </div>
        </div>
      ) : view === "lanes" ? (
        <LanesView
          tasks={tasks}
          designers={designers}
          onOpen={setOpenId}
          onReload={load}
          onStatus={(id, status) => patch(id, { status })}
          onReassign={(id, designerId) => patch(id, { designerId })}
          onDelete={del}
        />
      ) : view === "qc" ? (
        <QcView clientId={clientFilter} onOpen={setOpenId} />
      ) : (
        <CompletedView clientId={clientFilter} designers={designers} onOpen={setOpenId} />
      )}

      {showCreate ? (
        <CreateBriefModal
          clients={clients}
          designers={designers}
          groups={groups}
          initialGroupId={createGroupId}
          onClose={() => { setShowCreate(false); setCreateGroupId(null); }}
          onCreated={() => {
            setShowCreate(false);
            setCreateGroupId(null);
            load();
          }}
        />
      ) : null}

      {openId ? (
        <StudioTaskDrawer taskId={openId} meId={meId} onClose={() => setOpenId(null)} onChanged={load} />
      ) : null}
    </div>
  );
}

// הוספת משימה מהירה בשורה (כמו במאנדיי): לקוח + כותרת + Enter — בלי לפתוח מודל.
// הלקוח האחרון שנבחר נשמר בדפדפן; "בריף מלא" פותח את הטופס המלא כרגיל.
function QuickAddTask({
  groupId,
  clients,
  onAdded,
  onFullBrief,
}: {
  groupId: string | null;
  clients: Opt[];
  onAdded: () => void;
  onFullBrief: () => void;
}) {
  const [clientId, setClientId] = useState<string>(() =>
    typeof window !== "undefined" ? localStorage.getItem("studio-quickadd-client") || "" : ""
  );
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  async function add() {
    if (!title.trim() || !clientId) return;
    setBusy(true);
    try {
      await api("/api/design-tasks", {
        method: "POST",
        json: { clientId, title: title.trim(), briefType: "post", priority: "normal", groupId },
      });
      setTitle("");
      onAdded();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-[#3a5bd9] focus:outline-none";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Icon name="plus" className="h-3.5 w-3.5 text-slate-400" />
      <select
        value={clientId}
        onChange={(e) => {
          setClientId(e.target.value);
          try { localStorage.setItem("studio-quickadd-client", e.target.value); } catch { /* לא קריטי */ }
        }}
        className={`${inputCls} w-36`}
        title="לקוח"
      >
        <option value="">לקוח…</option>
        {clients.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
      </select>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
        placeholder="משימה מהירה — Enter להוספה"
        className={`${inputCls} min-w-48 flex-1`}
        disabled={busy}
      />
      <button
        onClick={add}
        disabled={busy || !title.trim() || !clientId}
        className="rounded-lg bg-[#3a5bd9]/10 px-2.5 py-1 text-[11px] font-medium text-[#3a5bd9] transition hover:bg-[#3a5bd9]/20 disabled:opacity-40"
      >
        הוספה
      </button>
      <button onClick={onFullBrief} className="text-[11px] text-slate-400 transition hover:text-[#3a5bd9]" title="פתיחת טופס הבריף המלא">
        בריף מלא…
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// עזרי שבוע — שבוע עבודה מתחיל ביום ראשון (00:00 מקומי). הגלגול והתצוגה
// מתבססים על חלון של 7 ימים מיום ראשון.
// ---------------------------------------------------------------------------
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
function startOfWeek(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - x.getDay()); // ראשון = 0
  return x;
}
const fmtDayMonth = (d: Date) =>
  new Intl.DateTimeFormat("he-IL", { day: "2-digit", month: "2-digit" }).format(d);
const fmtSlot = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("he-IL", {
        timeZone: "Asia/Jerusalem",
        weekday: "short",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(iso))
    : "ללא מועד";

// כרטיס משימה במסלול מעצב/ת — כותרת (פתיחה), לקוח, מועד, ושינוי סטטוס בשורה.
function LaneCard({
  t,
  designers,
  onOpen,
  onStatus,
  onReassign,
  onDelete,
  onDragStartCard,
  onDragEndCard,
  dragging,
}: {
  t: DTask;
  designers: Opt[];
  onOpen: (id: string) => void;
  onStatus: (id: string, status: string) => void;
  onReassign: (id: string, designerId: string | null) => void;
  onDelete: (id: string) => void;
  onDragStartCard: (id: string) => void;
  onDragEndCard: () => void;
  dragging: boolean;
}) {
  // גרירה מתחילה רק מהידית ⠿ (ref סינכרוני) — כך ה-selects שבכרטיס לא נלחמים בגרירה.
  const armed = useRef(false);
  return (
    <div
      draggable
      onDragStart={(e) => {
        if (!armed.current) { e.preventDefault(); return; }
        onDragStartCard(t.id);
      }}
      onDragEnd={() => { armed.current = false; onDragEndCard(); }}
      className={`rounded-lg border px-2.5 py-2 text-right text-xs transition ${dragging ? "opacity-40" : ""} ${
        t.overdue ? "border-rose-300 bg-rose-50" : "border-slate-200 bg-white hover:border-[#3a5bd9]/40"
      }`}
    >
      <div className="flex items-start gap-1">
        <span
          onMouseDown={() => { armed.current = true; }}
          onMouseUp={() => { armed.current = false; }}
          title="גרירה — העברה למעצב/ת אחר/ת"
          className="shrink-0 cursor-grab select-none text-slate-400 transition hover:text-[#3a5bd9]"
        >
          ⠿
        </span>
        <button
          onClick={() => onOpen(t.id)}
          title={t.title}
          className="min-w-0 flex-1 truncate text-right font-medium text-slate-800 hover:text-[#3a5bd9]"
        >
          {t.title}
        </button>
        {t.round > 1 ? <Chip color="#f97316">סבב {t.round}</Chip> : null}
        <button
          onClick={(e) => { e.stopPropagation(); onDelete(t.id); }}
          title="מחיקת הבריף"
          className="shrink-0 text-slate-300 transition hover:text-rose-500"
        >
          <Icon name="trash" className="h-3.5 w-3.5" />
        </button>
      </div>
      {t.client ? (
        <div className="mt-0.5 truncate text-[11px] font-medium" style={{ color: t.client.color ?? "#64748b" }} title={t.client.name}>
          {t.client.name}
        </div>
      ) : null}
      <div className="mt-1 flex items-center justify-between gap-1">
        <span className="text-[10px] text-slate-500" dir="ltr">
          {fmtSlot(t.scheduledAt)}
        </span>
        {t.overdue ? <span className="text-[10px] font-bold text-rose-500">באיחור</span> : null}
      </div>
      {/* פליפ מעצב/ת — החלפה מהירה בלי גרירה */}
      <select
        value={t.designer?.id ?? ""}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onReassign(t.id, e.target.value || null)}
        className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-1.5 py-1 text-[11px] text-slate-600"
        title="החלפת מעצב/ת"
      >
        <option value="">👤 — לא משויך —</option>
        {designers.map((d) => (
          <option key={d.id} value={d.id}>👤 {d.name}</option>
        ))}
      </select>
      <select
        value={t.status}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => onStatus(t.id, e.target.value)}
        className="mt-1 w-full rounded-md border px-1.5 py-1 text-[11px] font-medium"
        style={{
          borderColor: DESIGN_STATUS_COLORS[t.status],
          color: DESIGN_STATUS_COLORS[t.status],
          backgroundColor: `${DESIGN_STATUS_COLORS[t.status]}14`,
        }}
      >
        {DESIGN_STATUSES.map((s) => (
          <option key={s} value={s} style={{ color: "#0f172a" }}>
            {DESIGN_STATUS_LABELS[s]}
          </option>
        ))}
      </select>
    </div>
  );
}

// מסלול עבודה לכל מעצב/ת, מסונן לשבוע. פס "באיחור / ללא מועד" תמיד גלוי בראש
// כל מסלול כדי ששום דבר לא יתפספס, כפתור "גלגל לשבוע הבא", וגרירת משימה בין
// מסלולים = העברת מעצב/ת (וגם פליפ בכרטיס).
function LanesView({
  tasks,
  designers,
  onOpen,
  onReload,
  onStatus,
  onReassign,
  onDelete,
}: {
  tasks: DTask[];
  designers: Opt[];
  onOpen: (id: string) => void;
  onReload: () => void;
  onStatus: (id: string, status: string) => void;
  onReassign: (id: string, designerId: string | null) => void;
  onDelete: (id: string) => void;
}) {
  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()));
  const [rolling, setRolling] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overLane, setOverLane] = useState<string | null>(null);
  const weekEndMs = weekStart.getTime() + WEEK_MS;
  const isThisWeek = startOfWeek(new Date()).getTime() === weekStart.getTime();
  const weekLabel = `${fmtDayMonth(weekStart)} – ${fmtDayMonth(new Date(weekStart.getTime() + 6 * DAY_MS))}`;

  const cols = [...designers.map((d) => ({ id: d.id, name: d.name })), { id: "", name: "לא משויך" }];

  // לכל מעצב/ת: "פתוחות" (ללא מועד או מועד לפני השבוע שנבחר) + "השבוע".
  function split(list: DTask[]) {
    const backlog: DTask[] = [];
    const week: DTask[] = [];
    for (const t of list) {
      if (!t.scheduledAt) {
        backlog.push(t);
        continue;
      }
      const ms = new Date(t.scheduledAt).getTime();
      if (ms < weekStart.getTime()) backlog.push(t);
      else if (ms < weekEndMs) week.push(t);
      // עתידי (שבוע הבא ואילך) — ייראה בניווט קדימה
    }
    const byTime = (a: DTask, b: DTask) => (a.scheduledAt || "z").localeCompare(b.scheduledAt || "z");
    return { backlog: backlog.sort(byTime), week: week.sort(byTime) };
  }

  function dropOnLane(laneId: string) {
    const id = dragId;
    setDragId(null);
    setOverLane(null);
    if (!id) return;
    const task = tasks.find((t) => t.id === id);
    if (!task || (task.designer?.id ?? "") === laneId) return; // אותו מעצב/ת — אין שינוי
    onReassign(id, laneId || null);
  }

  async function rollover() {
    if (
      !confirm(
        `לגלגל את כל המשימות הפתוחות מהשבוע (${weekLabel}) לשבוע הבא?\n\n` +
          `כל משימה שלא אושרה תזוז לאותו יום+שעה, שבוע קדימה, ותסתנכרן מחדש ליומן ה-Google של המעצב/ת.`
      )
    )
      return;
    setRolling(true);
    try {
      const r = await api<{ moved: number }>("/api/design-tasks/rollover", {
        method: "POST",
        json: { weekStart: weekStart.toISOString() },
      });
      onReload();
      alert(r.moved > 0 ? `✅ ${r.moved} משימות גולגלו לשבוע הבא.` : "אין משימות פתוחות לגלגול בשבוע הזה.");
    } catch (e: any) {
      alert(e.message);
    } finally {
      setRolling(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-0.5 rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
          <button
            onClick={() => setWeekStart(new Date(weekStart.getTime() - WEEK_MS))}
            className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100"
          >
            ← שבוע קודם
          </button>
          <button
            onClick={() => setWeekStart(startOfWeek(new Date()))}
            className={`rounded px-2.5 py-1 font-medium ${isThisWeek ? "bg-[#3a5bd9] text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            השבוע
          </button>
          <button
            onClick={() => setWeekStart(new Date(weekStart.getTime() + WEEK_MS))}
            className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100"
          >
            שבוע הבא →
          </button>
        </div>
        <span className="text-sm font-semibold text-slate-700" dir="ltr">
          {weekLabel}
        </span>
        <Button
          variant="ghost"
          size="sm"
          onClick={rollover}
          disabled={rolling}
          className="mr-auto !border-amber-300 !text-amber-700 hover:!bg-amber-50"
          title="מזיז את כל המשימות שלא הושלמו מהשבוע שנבחר לשבוע שאחריו"
        >
          {rolling ? "מגלגל…" : "⤼ גלגל משימות פתוחות לשבוע הבא"}
        </Button>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(240px,1fr))` }}>
          {cols.map((c) => {
            const mine = tasks.filter((t) => (t.designer?.id ?? "") === c.id);
            const { backlog, week } = split(mine);
            const cardProps = (t: DTask) => ({
              t,
              designers,
              onOpen,
              onStatus,
              onReassign,
              onDelete,
              onDragStartCard: setDragId,
              onDragEndCard: () => { setDragId(null); setOverLane(null); },
              dragging: dragId === t.id,
            });
            return (
              <div
                key={c.id || "none"}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); setOverLane(c.id); } }}
                onDragLeave={() => setOverLane((v) => (v === c.id ? null : v))}
                onDrop={(e) => { if (dragId) { e.preventDefault(); dropOnLane(c.id); } }}
              >
                <Card className={`!p-3 transition ${overLane === c.id && dragId ? "ring-2 ring-[#3a5bd9]/60" : ""}`}>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-700">{c.name}</h3>
                    <div className="flex items-center gap-1">
                      {backlog.length > 0 ? <Chip color="#f87171">{backlog.length} פתוחות</Chip> : null}
                      <Chip color={week.length > 5 ? "#f59e0b" : "#34d399"}>{week.length}</Chip>
                    </div>
                  </div>
                  {backlog.length > 0 ? (
                    <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50/60 p-1.5">
                      <p className="mb-1 px-1 text-[10px] font-bold text-rose-500">⚠️ באיחור / ללא מועד</p>
                      <div className="flex flex-col gap-1.5">
                        {backlog.map((t) => (
                          <LaneCard key={t.id} {...cardProps(t)} />
                        ))}
                      </div>
                    </div>
                  ) : null}
                  <div className="flex min-h-[40px] flex-col gap-1.5">
                    {week.map((t) => (
                      <LaneCard key={t.id} {...cardProps(t)} />
                    ))}
                    {week.length === 0 ? (
                      <p className="py-2 text-center text-[11px] text-slate-400">
                        {dragId ? "שחררו כאן" : backlog.length === 0 ? "אין משימות" : "אין משימות השבוע"}
                      </p>
                    ) : null}
                  </div>
                </Card>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// סרגל סגירה מרוכזת — מופיע כשהלוח הפעיל מסונן לפי לקוח: שינוי סטטוס לכל
// המשימות המוצגות בבת אחת (למשל סגירת לקוח שלם).
function BulkStatusBar({
  count,
  clientName,
  busy,
  onApply,
}: {
  count: number;
  clientName: string;
  busy: boolean;
  onApply: (status: string) => void;
}) {
  const [status, setStatus] = useState("qc");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#3a5bd9]/30 bg-[#3a5bd9]/5 px-4 py-2.5">
      <span className="text-sm font-bold text-slate-700">🏢 {clientName}</span>
      <span className="text-xs text-slate-500">· {count} משימות מוצגות · סגירה מרוכזת:</span>
      <select
        value={status}
        onChange={(e) => setStatus(e.target.value)}
        className="rounded-lg border px-2 py-1 text-xs font-medium"
        style={{
          borderColor: DESIGN_STATUS_COLORS[status],
          color: DESIGN_STATUS_COLORS[status],
          backgroundColor: `${DESIGN_STATUS_COLORS[status]}14`,
        }}
      >
        {DESIGN_STATUSES.map((s) => (
          <option key={s} value={s} style={{ color: "#0f172a" }}>
            {DESIGN_STATUS_LABELS[s]}
          </option>
        ))}
      </select>
      <Button size="sm" onClick={() => onApply(status)} disabled={busy}>
        {busy ? "מעדכן…" : "החל על כל המשימות"}
      </Button>
    </div>
  );
}

// משימה בארכיון/בקרת-איכות — כוללת את כל שדות הסקלר (status/scheduledAt/approvedAt…)
// כי ה-API מחזיר אותם ב-include, + התוצרים.
interface ArchiveTask {
  id: string;
  title: string;
  status: string;
  approvedAt: string | null;
  scheduledAt: string | null;
  updatedAt: string | null;
  dueAt: string | null;
  round: number;
  client: { id: string; name: string; color: string | null } | null;
  designer: { id: string; name: string } | null;
  assets: { id: string; fileName: string | null; kind: string; round: number }[];
}

// צ'יפים של תוצרים (קישורי הורדה).
function DeliverableChips({ assets }: { assets: ArchiveTask["assets"] }) {
  if (assets.length === 0) return <span className="mt-1 block text-[11px] text-slate-400">אין תוצרים מצורפים</span>;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {assets.map((a) => (
        <a
          key={a.id}
          href={`/api/design-assets/${a.id}`}
          target="_blank"
          rel="noopener noreferrer"
          title="פתיחת התוצר בטאב חדש"
          className="max-w-[240px] truncate rounded-full border border-[#3a5bd9]/30 bg-[#3a5bd9]/5 px-2 py-0.5 text-[11px] text-[#3a5bd9] hover:bg-[#3a5bd9]/10"
        >
          📎 {a.fileName || "קובץ"}
        </a>
      ))}
    </div>
  );
}

// לשונית "בקרת איכות" — משימות שנכנסו ל-qc. לכל משימה 2 פעולות: החזרה
// לתיקונים (→ בעבודה, סבב חדש) או אישור לעלייה לאוויר (→ מאושר לעלות לאוויר → הושלמו).
function QcView({ clientId, onOpen }: { clientId: string; onOpen: (id: string) => void }) {
  const [tasks, setTasks] = useState<ArchiveTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoading(true);
    const qs = clientId ? `?clientId=${clientId}` : "";
    api<{ tasks: ArchiveTask[] }>(`/api/design-tasks/qc${qs}`)
      .then((d) => setTasks(d.tasks))
      .finally(() => setLoading(false));
  }, [clientId]);
  useEffect(() => { load(); }, [load]);

  async function setStatus(id: string, status: string) {
    setBusyId(id);
    try {
      await api(`/api/design-tasks/${id}`, { method: "PATCH", json: { status } });
      load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId(null);
    }
  }

  const byClient = groupByClient(tasks);

  if (loading) return <Card><p className="py-8 text-center text-sm text-slate-500">טוען…</p></Card>;
  if (tasks.length === 0)
    return (
      <Card>
        <p className="py-8 text-center text-sm text-slate-600">
          אין משימות בבקרת איכות. ברגע שמשימה עוברת לסטטוס ״בקרת איכות״ היא תופיע כאן לאישור.
        </p>
      </Card>
    );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] text-slate-500">
        משימות שהגיעו לבקרת איכות. אישור ← עובר ל״מאושר לעלות לאוויר״ (לשונית הושלמו). החזרה ← חוזר למעצב/ת לתיקונים.
      </p>
      {byClient.map((g) => (
        <Card key={g.id} className="!p-0 overflow-hidden">
          <ClientGroupHeader name={g.name} color={g.color} count={g.items.length} />
          <div className="border-t border-slate-200 px-3 py-1">
            {g.items.map((t) => (
              <div key={t.id} className="border-b border-slate-100 py-2.5 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={() => onOpen(t.id)} className="font-medium text-slate-800 hover:text-[#3a5bd9]">
                    {t.title}
                  </button>
                  {t.designer ? <span className="text-[11px] text-slate-400">· {t.designer.name}</span> : null}
                  {t.round > 1 ? <Chip color="#f97316">סבב {t.round}</Chip> : null}
                </div>
                <DeliverableChips assets={t.assets} />
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId === t.id}
                    onClick={() => setStatus(t.id, "in_progress")}
                    className="!border-orange-300 !text-orange-700 hover:!bg-orange-50"
                  >
                    ↩ החזר לתיקונים
                  </Button>
                  <Button
                    size="sm"
                    disabled={busyId === t.id}
                    onClick={() => setStatus(t.id, "ready_to_publish")}
                  >
                    ✓ מאשר לעלייה לאוויר
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

// קיבוץ לפי לקוח — סדר הלקוחות לפי המשימה האחרונה (המערך כבר ממוין desc בשרת).
function groupByClient(tasks: ArchiveTask[]) {
  const out: { id: string; name: string; color: string | null; items: ArchiveTask[] }[] = [];
  const idx = new Map<string, number>();
  for (const t of tasks) {
    const key = t.client?.id ?? "none";
    if (!idx.has(key)) {
      idx.set(key, out.length);
      out.push({ id: key, name: t.client?.name ?? "ללא לקוח", color: t.client?.color ?? null, items: [] });
    }
    out[idx.get(key)!].items.push(t);
  }
  return out;
}

function ClientGroupHeader({ name, color, count }: { name: string; color: string | null; count: number }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2.5" style={{ boxShadow: `inset 4px 0 0 ${color ?? "#64748b"}` }}>
      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color ?? "#64748b" }} />
      <span className="font-bold text-slate-800">{name}</span>
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-400">{count}</span>
    </div>
  );
}

// שורת משימה בארכיון — כותרת, מעצב/ת, סטטוס (ממתין-לאוויר/הושלם), תוצרים,
// וכפתור "עלה לאוויר" ל-ready_to_publish.
function ArchiveRow({
  t,
  busy,
  onOpen,
  onApprove,
}: {
  t: ArchiveTask;
  busy: boolean;
  onOpen: (id: string) => void;
  onApprove: (id: string) => void;
}) {
  const pending = t.status === "ready_to_publish";
  return (
    <div className="border-b border-slate-100 py-2.5 last:border-0">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => onOpen(t.id)} className="font-medium text-slate-800 hover:text-[#3a5bd9]">
          {t.title}
        </button>
        {t.designer ? <span className="text-[11px] text-slate-400">· {t.designer.name}</span> : null}
        <span
          className="rounded-full px-1.5 py-px text-[10px] font-medium"
          style={{ color: DESIGN_STATUS_COLORS[t.status], backgroundColor: `${DESIGN_STATUS_COLORS[t.status]}1a` }}
        >
          {DESIGN_STATUS_LABELS[t.status]}
        </span>
        <span className="mr-auto text-[11px] text-slate-400" dir="ltr">
          {t.approvedAt ? `אושר ${fmtDayMonth(new Date(t.approvedAt))}` : t.updatedAt ? fmtDayMonth(new Date(t.updatedAt)) : ""}
        </span>
      </div>
      <DeliverableChips assets={t.assets} />
      {pending ? (
        <div className="mt-2">
          <Button size="sm" disabled={busy} onClick={() => onApprove(t.id)} className="!bg-emerald-600 hover:!bg-emerald-700">
            🚀 עלה לאוויר → אושר/הושלם
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// לשונית "הושלמו" — "מאושר לעלות לאוויר" + "אושר/הושלם", עם התוצרים. שתי תצוגות:
// לפי לקוח (חדש-למעלה) או לפי מעצב+שבוע (כמו לוח המעצבים). חיפוש + סינון-לקוח גלובלי.
function CompletedView({
  clientId,
  designers,
  onOpen,
}: {
  clientId: string;
  designers: Opt[];
  onOpen: (id: string) => void;
}) {
  const [tasks, setTasks] = useState<ArchiveTask[]>([]);
  const [q, setQ] = useState("");
  const [qDeb, setQDeb] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mode, setMode] = useState<"client" | "designer">("client");
  const [weekStart, setWeekStart] = useState<Date>(() => startOfWeek(new Date()));

  useEffect(() => {
    const t = setTimeout(() => setQDeb(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (qDeb) params.set("q", qDeb);
    if (clientId) params.set("clientId", clientId);
    const qs = params.toString();
    api<{ tasks: ArchiveTask[] }>(`/api/design-tasks/completed${qs ? `?${qs}` : ""}`)
      .then((d) => setTasks(d.tasks))
      .finally(() => setLoading(false));
  }, [qDeb, clientId]);
  useEffect(() => { load(); }, [load]);

  async function approve(id: string) {
    setBusyId(id);
    try {
      await api(`/api/design-tasks/${id}`, { method: "PATCH", json: { status: "approved" } });
      load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusyId(null);
    }
  }

  const byClient = groupByClient(tasks);
  const weekEndMs = weekStart.getTime() + WEEK_MS;
  const isThisWeek = startOfWeek(new Date()).getTime() === weekStart.getTime();
  const weekLabel = `${fmtDayMonth(weekStart)} – ${fmtDayMonth(new Date(weekStart.getTime() + 6 * DAY_MS))}`;
  const cols = [...designers.map((d) => ({ id: d.id, name: d.name })), { id: "", name: "לא משויך" }];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-72 max-w-full">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQ("")}
            placeholder="🔍 חיפוש בארכיון — משימה / לקוח / מעצב/ת / קובץ…"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 pl-8 text-sm text-slate-700 placeholder-slate-400 focus:border-[#3a5bd9] focus:outline-none"
          />
          {q ? (
            <button type="button" onClick={() => setQ("")} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">✕</button>
          ) : null}
        </div>
        <div className="mr-auto flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
          <button
            onClick={() => setMode("client")}
            className={`rounded px-2.5 py-1 ${mode === "client" ? "bg-[#3a5bd9] text-white" : "text-slate-500 hover:text-slate-700"}`}
          >
            🏢 לפי לקוח
          </button>
          <button
            onClick={() => setMode("designer")}
            className={`rounded px-2.5 py-1 ${mode === "designer" ? "bg-[#3a5bd9] text-white" : "text-slate-500 hover:text-slate-700"}`}
          >
            👤 לפי מעצב/שבוע
          </button>
        </div>
      </div>

      {mode === "designer" ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
            <button onClick={() => setWeekStart(new Date(weekStart.getTime() - WEEK_MS))} className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100">← שבוע קודם</button>
            <button onClick={() => setWeekStart(startOfWeek(new Date()))} className={`rounded px-2.5 py-1 font-medium ${isThisWeek ? "bg-[#3a5bd9] text-white" : "text-slate-600 hover:bg-slate-100"}`}>השבוע</button>
            <button onClick={() => setWeekStart(new Date(weekStart.getTime() + WEEK_MS))} className="rounded px-2 py-1 text-slate-500 hover:bg-slate-100">שבוע הבא →</button>
          </div>
          <span className="text-sm font-semibold text-slate-700" dir="ltr">{weekLabel}</span>
        </div>
      ) : null}

      {loading ? (
        <Card><p className="py-8 text-center text-sm text-slate-500">טוען…</p></Card>
      ) : tasks.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-sm text-slate-600">
            {qDeb ? `לא נמצאו תוצאות עבור ״${qDeb}״.` : "עדיין אין משימות שהושלמו. משימה שאושרה בבקרת איכות תופיע כאן עם התוצרים."}
          </p>
        </Card>
      ) : mode === "client" ? (
        byClient.map((g) => (
          <Card key={g.id} className="!p-0 overflow-hidden">
            <ClientGroupHeader name={g.name} color={g.color} count={g.items.length} />
            <div className="border-t border-slate-200 px-3 py-1">
              {g.items.map((t) => (
                <ArchiveRow key={t.id} t={t} busy={busyId === t.id} onOpen={onOpen} onApprove={approve} />
              ))}
            </div>
          </Card>
        ))
      ) : (
        <div className="overflow-x-auto pb-1">
          <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(240px,1fr))` }}>
            {cols.map((c) => {
              const mine = tasks.filter((t) => {
                if ((t.designer?.id ?? "") !== c.id) return false;
                if (!t.scheduledAt) return false;
                const ms = new Date(t.scheduledAt).getTime();
                return ms >= weekStart.getTime() && ms < weekEndMs;
              }).sort((a, b) => (a.scheduledAt || "").localeCompare(b.scheduledAt || ""));
              return (
                <Card key={c.id || "none"} className="!p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-700">{c.name}</h3>
                    <Chip color="#34d399">{mine.length}</Chip>
                  </div>
                  <div className="flex flex-col gap-2">
                    {mine.map((t) => (
                      <div key={t.id} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs">
                        <div className="flex items-center gap-1">
                          <button onClick={() => onOpen(t.id)} className="min-w-0 flex-1 truncate text-right font-medium text-slate-800 hover:text-[#3a5bd9]">{t.title}</button>
                          <span className="rounded-full px-1.5 py-px text-[10px] font-medium" style={{ color: DESIGN_STATUS_COLORS[t.status], backgroundColor: `${DESIGN_STATUS_COLORS[t.status]}1a` }}>{DESIGN_STATUS_LABELS[t.status]}</span>
                        </div>
                        <span className="mt-0.5 block text-[10px] text-slate-500" dir="ltr">{fmtSlot(t.scheduledAt)}</span>
                        <DeliverableChips assets={t.assets} />
                        {t.status === "ready_to_publish" ? (
                          <Button size="sm" disabled={busyId === t.id} onClick={() => approve(t.id)} className="mt-2 !bg-emerald-600 hover:!bg-emerald-700">🚀 עלה לאוויר</Button>
                        ) : null}
                      </div>
                    ))}
                    {mine.length === 0 ? <p className="py-2 text-center text-[11px] text-slate-400">אין משימות השבוע</p> : null}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// מידות מוכנות לבריף. ה-SizePicker הוא רכיב מבוקר שעובד ישירות מול מחרוזת
// ה-specs (מופרדת בפסיקים) — בלי שינוי במודל/API. מידה שאינה preset מוצגת
// כתגית מותאמת נשלפת.
const PRESET_SIZES: { v: string; hint?: string }[] = [
  { v: "1080×1080", hint: "ריבוע" },
  { v: "1080×1920", hint: "סטורי" },
  { v: "1080×1350", hint: "אנכי" },
  { v: "1200×628", hint: "פייסבוק" },
  { v: "4.25" },
];

function SizePicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [custom, setCustom] = useState("");
  const selected = value.split(",").map((s) => s.trim()).filter(Boolean);
  const presets = PRESET_SIZES.map((p) => p.v);
  const has = (s: string) => selected.includes(s);
  const commit = (arr: string[]) => onChange(arr.join(", "));
  const toggle = (s: string) => commit(has(s) ? selected.filter((x) => x !== s) : [...selected, s]);
  const allSelected = presets.every(has);
  const toggleAll = () =>
    commit(
      allSelected
        ? selected.filter((s) => !presets.includes(s))
        : [...selected.filter((s) => !presets.includes(s)), ...presets]
    );
  const addCustom = () => {
    const c = custom.trim();
    if (c && !has(c)) commit([...selected, c]);
    setCustom("");
  };
  const customChips = selected.filter((s) => !presets.includes(s));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {PRESET_SIZES.map((p) => (
          <button
            key={p.v}
            type="button"
            onClick={() => toggle(p.v)}
            className={`rounded-lg border px-3 py-1.5 text-xs transition ${
              has(p.v)
                ? "border-[#3a5bd9] bg-[#3a5bd9]/10 font-medium text-[#3a5bd9]"
                : "border-slate-300 text-slate-600 hover:border-slate-400"
            }`}
          >
            {p.v}
            {p.hint ? <span className="mr-1 text-slate-400">· {p.hint}</span> : null}
          </button>
        ))}
        <button
          type="button"
          onClick={toggleAll}
          className={`rounded-lg border px-3 py-1.5 text-xs transition ${
            allSelected
              ? "border-[#3a5bd9] bg-[#3a5bd9] text-white"
              : "border-dashed border-slate-400 text-slate-600 hover:border-[#3a5bd9] hover:text-[#3a5bd9]"
          }`}
        >
          {allSelected ? "נקה הכל" : "בחר הכל"}
        </button>
      </div>

      {customChips.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {customChips.map((s) => (
            <span
              key={s}
              className="inline-flex items-center gap-1 rounded-lg border border-[#3a5bd9] bg-[#3a5bd9]/10 px-2.5 py-1 text-xs font-medium text-[#3a5bd9]"
            >
              {s}
              <button type="button" onClick={() => toggle(s)} className="text-[#3a5bd9]/70 hover:text-red-600" title="הסרה">
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <div className="flex gap-2">
        <Input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
          placeholder="מידה מותאמת (למשל 1920×1080, A4, PDF להדפסה)…"
          className="!text-xs"
        />
        <Button type="button" variant="ghost" size="sm" onClick={addCustom} disabled={!custom.trim()}>
          הוסף
        </Button>
      </div>
    </div>
  );
}

function CreateBriefModal({
  clients,
  designers,
  groups,
  initialGroupId,
  onClose,
  onCreated,
}: {
  clients: Opt[];
  designers: Opt[];
  groups: Group[];
  initialGroupId?: string | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [form, setForm] = useState({
    clientId: "",
    title: "",
    briefType: "post",
    brief: "",
    specs: "",
    priority: "normal",
    designerId: "",
    groupId: initialGroupId || "",
    scheduledAt: "",
    durationMin: "60",
    dueAt: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refs, setRefs] = useState<{ fileKey: string; fileName: string; mimeType: string | null }[]>([]);
  const [upBusy, setUpBusy] = useState(false);
  const [upRows, setUpRows] = useState<UploadRow[]>([]);
  const refInput = useRef<HTMLInputElement>(null);

  async function uploadRefs(files: FileList) {
    if (!form.clientId) {
      setError("בחרו לקוח לפני העלאת רפרנסים");
      return;
    }
    setUpBusy(true);
    setError("");
    const list = Array.from(files);
    const rows: UploadRow[] = list.map((f) => ({ id: newUploadId(), name: f.name, pct: 0, status: "uploading" }));
    setUpRows(rows);
    const upd = (id: string, patch: Partial<UploadRow>) =>
      setUpRows((u) => u.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    try {
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        const row = rows[i];
        try {
          const res = await uploadFileWithProgress(
            file,
            { clientId: form.clientId, category: "design" },
            (pct) => upd(row.id, { pct })
          );
          upd(row.id, { status: "done" });
          setRefs((p) => [...p, { fileKey: res.key, fileName: res.fileName, mimeType: res.mimeType }]);
        } catch (e: any) {
          upd(row.id, { status: "error", error: e.message });
          throw e;
        }
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUpBusy(false);
      setTimeout(() => setUpRows((u) => u.filter((x) => x.status === "error")), 2500);
      if (refInput.current) refInput.current.value = "";
    }
  }

  // ניסוח AI על הטקסט בלבד — צילומי המסך שהודבקו נשמרים ומצורפים חזרה בסוף.
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const briefValue = form.brief.trim() ? form.brief.trim() : null;
      await api("/api/design-tasks", {
        method: "POST",
        json: {
          clientId: form.clientId,
          title: form.title,
          briefType: form.briefType,
          brief: briefValue,
          specs: form.specs || null,
          priority: form.priority,
          designerId: form.designerId || null,
          groupId: form.groupId || null,
          scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : null,
          durationMin: Number(form.durationMin) || 60,
          dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : null,
          references: refs.length ? refs : undefined,
        },
      });
      onCreated();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="בריף עיצוב חדש" onClose={onClose} wide>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {error ? <p className="text-sm text-red-600">{error}</p> : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="לקוח">
            <SearchSelect
              value={form.clientId}
              onChange={(id) => setForm({ ...form, clientId: id })}
              options={clients}
              placeholder="הקלידו לחיפוש לקוח…"
              required
            />
          </Field>
          <Field label="סוג עבודה">
            <Select value={form.briefType} onChange={(e) => setForm({ ...form, briefType: e.target.value })}>
              {BRIEF_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="כותרת המשימה">
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        </Field>
        <Field label="בריף מפורט למעצב/ת" hint="לצירוף צילומי מסך/דוגמאות — השתמשו ב״רפרנסים / דוגמאות״ למטה.">
          <textarea
            value={form.brief}
            onChange={(e) => setForm((f) => ({ ...f, brief: e.target.value }))}
            rows={6}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-[#3a5bd9] focus:outline-none"
            placeholder="כתבו את הבריף למעצב/ת — מטרה, מסר, סגנון, טקסטים, צבעים, מה חובה לכלול…"
          />
        </Field>
        <Field label="מידות / פורמט" hint="בחרו מידות מוכנות, לחצו ״בחר הכל״, או הוסיפו מידה משלכם.">
          <SizePicker value={form.specs} onChange={(specs) => setForm((f) => ({ ...f, specs }))} />
        </Field>
        <div className="w-44">
          <Field label="עדיפות">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {DESIGN_PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="קבוצה בלוח">
          <Select value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
            <option value="">— ללא קבוצה —</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </Field>

        <Field label="רפרנסים / דוגמאות למעצב/ת">
          <input
            ref={refInput}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => e.target.files?.length && uploadRefs(e.target.files)}
          />
          {upRows.length > 0 ? <div className="mb-1.5"><UploadProgress rows={upRows} /></div> : null}
          <div className="flex flex-col gap-1.5">
            {refs.map((r, i) => (
              <div
                key={i}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700"
              >
                <Icon name="doc" className="h-4 w-4 text-cyan-400" />
                <span className="flex-1 truncate">{r.fileName}</span>
                <button
                  type="button"
                  onClick={() => setRefs((p) => p.filter((_, j) => j !== i))}
                  className="text-slate-600 hover:text-rose-400"
                >
                  <Icon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={upBusy || !form.clientId}
            onClick={() => refInput.current?.click()}
            className="mt-1"
          >
            <Icon name="upload" className="h-4 w-4" />
            {upBusy ? "מעלה…" : "העלאת רפרנסים"}
          </Button>
          {!form.clientId ? (
            <p className="mt-1 text-[11px] text-slate-500">בחרו לקוח כדי להעלות רפרנסים.</p>
          ) : null}
        </Field>

        <div className="grid grid-cols-3 gap-3">
          <Field label="מעצב/ת">
            <Select value={form.designerId} onChange={(e) => setForm({ ...form, designerId: e.target.value })}>
              <option value="">— לא משויך —</option>
              {designers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="תזמון בלו״ז">
            <DateTimeQuarter value={form.scheduledAt} onChange={(v) => setForm({ ...form, scheduledAt: v })} />
          </Field>
          <Field label="משך העבודה" hint="קובע את אורך האירוע ביומן המעצב/ת">
            <Select value={form.durationMin} onChange={(e) => setForm({ ...form, durationMin: e.target.value })}>
              <option value="30">חצי שעה</option>
              <option value="60">שעה</option>
              <option value="90">שעה וחצי</option>
              <option value="120">שעתיים</option>
              <option value="180">3 שעות</option>
              <option value="240">4 שעות</option>
              <option value="300">5 שעות</option>
              <option value="360">6 שעות</option>
              <option value="480">8 שעות</option>
            </Select>
          </Field>
          <Field label="דדליין ללקוח">
            <DateTimeQuarter value={form.dueAt} onChange={(v) => setForm({ ...form, dueAt: v })} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            ביטול
          </Button>
          <Button type="submit" disabled={busy || !form.clientId || !form.title}>
            {busy ? "יוצר…" : "יצירת בריף"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
