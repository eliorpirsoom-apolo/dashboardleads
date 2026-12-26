"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/fetcher";
import { formatDateTime, formatDuration } from "@/lib/format";
import { CHANNELS, LEAD_DOC_CATEGORIES, documentCategoryLabel } from "@/lib/defaults";
import { fireConfetti } from "@/lib/confetti";
import { Button, Chip, Field, Input, Select, Textarea, inputCls } from "@/components/ui";
import { DateTimeQuarter } from "@/components/DateTimeQuarter";
import { Icon } from "@/components/Icon";
import type { StatusOpt, UserOpt } from "./LeadsView";

interface Activity {
  id: string;
  actorName: string;
  kind: string;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
  createdAt: string;
}

interface DuplicateLead {
  id: string;
  number: number;
  fullName: string | null;
  receivedAt: string;
}

const ACTIVITY_LABELS: Record<string, string> = {
  create: "הליד נוצר",
  status: "שינוי סטטוס",
  assign: "שיוך מטפל",
  project: "שיוך לפרויקט",
  archive: "הועבר לארכיון",
  restore: "שוחזר מהארכיון",
  consent: "הסרה מדיוור",
  merge: "מיזוג כפילות",
  import: "יובא מקובץ",
  repeat: "🔁 פנייה חוזרת",
  duplicate: "🔁 זוהה כליד כפול",
  call_attempt: "☎️ ניסיון חיוג",
};

interface CustomField {
  id: string;
  key: string;
  label: string;
  fieldType: string;
  options: string | null;
}

interface ProjectOpt {
  id: string;
  name: string;
  units: { id: string; name: string; available: number }[];
}

interface FullLead {
  id: string;
  clientId: string;
  number: number;
  kind: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  channel: string | null;
  platform: string | null;
  audience: string | null;
  adName: string | null;
  campaignLabel: string | null;
  consent: boolean;
  archived: boolean;
  receivedAt: string;
  isDuplicate: boolean;
  duplicateOfNumber: number | null;
  data: string | null;
  statusId: string | null;
  unitTypeId: string | null;
  projectId: string | null;
  assigneeId: string | null;
  assignee: { id: string; name: string; phone?: string | null; whatsappPhone?: string | null } | null;
  activities: Activity[];
  callDurationSec: number | null;
  callRecordingUrl: string | null;
  callStatus: string | null;
  callAdNumber: string | null;
  callTargetNumber: string | null;
  callTargetName: string | null;
  callTranscript: string | null;
  callSummary: string | null;
  callRecordingKey: string | null;
  callTranscriptStatus: string | null;
  messages: {
    id: string;
    channel: string;
    status: string;
    kind: string;
    subject: string | null;
    to?: string;
    error?: string | null;
    sentAt?: string | null;
    createdAt: string;
  }[];
  status: StatusOpt | null;
  campaign: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  unitType: { id: string; name: string } | null;
  source: { id: string; name: string } | null;
  notes: { id: string; authorName: string; body: string; createdAt: string }[];
  tasks: { id: string; title: string; dueAt: string; type: string }[];
  contracts: { id: string; value: number; signedAt: string | null }[];
}

interface LeadDoc {
  id: string;
  category: string;
  fileName: string;
  size: number;
  createdAt: string;
  uploadedBy: { name: string } | null;
}

interface BotTurn {
  role: "lead" | "bot";
  text: string;
  at: string;
  intent?: string;
  sent?: boolean;
  note?: string;
}
interface BotConversation {
  state: string;
  slots: Record<string, unknown>;
  transcript: BotTurn[];
  messageCount: number;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  optedOut: boolean;
  handoffReason: string | null;
  sessionExpiresAt: string | null;
  updatedAt: string;
}
const BOT_STATE_LABELS: Record<string, string> = {
  new: "חדש",
  opener_sent: "נשלחה פתיחה",
  engaged: "בשיחה",
  qualifying: "באיסוף פרטים",
  meeting_offered: "הוצעה פגישה",
  handed_off: "הועבר לאדם",
  opted_out: "ביקש הסרה",
  stalled: "תקוע",
  done: "הושלם",
};
const BOT_SLOT_LABELS: Record<string, string> = {
  rooms: "חדרים",
  goal: "מטרה",
  budget: "תקציב",
  occupancy: "מגורים/השקעה",
  area: "אזור",
  maturity: "בשלות",
  propertyToSell: "נכס למכירה",
};

export default function LeadDrawer({
  leadId,
  statuses,
  users = [],
  onClose,
  onChanged,
}: {
  leadId: string;
  statuses: StatusOpt[];
  users?: UserOpt[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [lead, setLead] = useState<FullLead | null>(null);
  const [fields, setFields] = useState<CustomField[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateLead[]>([]);
  const [projects, setProjects] = useState<ProjectOpt[]>([]);
  const [edit, setEdit] = useState<Record<string, any>>({});
  const [customEdit, setCustomEdit] = useState<Record<string, any>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // חיווי שיגור חוזר ליעדים — באנר קבוע בראש הכרטיס (הצלחה / ללא יעד / כשל).
  const [forwardMsg, setForwardMsg] = useState<{ kind: "ok" | "warn" | "err"; text: string } | null>(null);
  // שיחת בוט המכירות של הליד (אם קיימת) — נטענת בנפרד מה-API.
  const [convo, setConvo] = useState<BotConversation | null>(null);
  useEffect(() => {
    api<{ conversation: BotConversation | null }>(`/api/leads/${leadId}/conversation`)
      .then((d) => setConvo(d.conversation))
      .catch(() => setConvo(null));
  }, [leadId]);
  const [sched, setSched] = useState({
    type: "callback",
    dueAt: "",
    minutesBefore: "60",
    email: true,
    sms: false,
    whatsapp: false,
    toAgent: true,
    toLead: false,
  });
  // מסמכי הליד (ת"ז/בקשת רכישה/חוזה) — נטענים בנפרד מהכרטיס.
  const [docs, setDocs] = useState<LeadDoc[]>([]);
  const [docCat, setDocCat] = useState<string>("id_card");
  const [docBusy, setDocBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<{
        lead: FullLead;
        customFields: CustomField[];
        duplicates: DuplicateLead[];
      }>(`/api/leads/${leadId}`);
      setLead(d.lead);
      setFields(d.customFields);
      setDuplicates(d.duplicates ?? []);
      setEdit({});
      setCustomEdit({});
      // Real-estate: offer unit-type linking (empty for other client types).
      api<{ projects: ProjectOpt[] }>(`/api/projects?clientId=${d.lead.clientId}`)
        .then((p) => setProjects(p.projects))
        .catch(() => {});
    } catch (e: any) {
      setError(e.message);
    }
  }, [leadId]);

  const loadDocs = useCallback(async (clientId: string) => {
    try {
      const d = await api<{ documents: LeadDoc[] }>(
        `/api/documents?clientId=${clientId}&leadId=${leadId}`
      );
      setDocs(d.documents);
    } catch {
      setDocs([]);
    }
  }, [leadId]);

  useEffect(() => {
    if (lead?.clientId) loadDocs(lead.clientId);
  }, [lead?.clientId, loadDocs]);

  // העלאת מסמכי ליד: קטן דרך השרת, גדול (עד 100MB) ישירות ל-R2 עם presign.
  async function uploadDocs(files: FileList | null) {
    if (!files || files.length === 0 || !lead) return;
    setDocBusy(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        let key: string, fileName = file.name, mimeType = file.type || "application/octet-stream";
        if (file.size > 3_500_000) {
          const pres = await api<{ target: { url: string; headers: Record<string, string> }; key: string }>(
            "/api/uploads/presign",
            {
              method: "POST",
              json: { clientId: lead.clientId, category: "lead-docs", fileName: file.name, mimeType, size: file.size },
            }
          );
          const put = await fetch(pres.target.url, { method: "PUT", headers: pres.target.headers, body: file });
          if (!put.ok) throw new Error(`העלאת "${file.name}" נכשלה`);
          key = pres.key;
        } else {
          const fd = new FormData();
          fd.append("file", file);
          fd.append("category", "lead-docs");
          fd.append("clientId", lead.clientId);
          const up = await fetch("/api/uploads/direct", { method: "POST", body: fd });
          const uj = await up.json();
          if (!up.ok) throw new Error(uj.error || `העלאת "${file.name}" נכשלה`);
          key = uj.key;
          fileName = uj.fileName;
          mimeType = uj.mimeType;
        }
        await api("/api/documents", {
          method: "POST",
          json: {
            clientId: lead.clientId,
            leadId: lead.id,
            category: docCat,
            fileKey: key,
            fileName,
            mimeType,
            size: file.size,
          },
        });
      }
      await loadDocs(lead.clientId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setDocBusy(false);
    }
  }

  async function deleteDoc(id: string) {
    if (!lead || !confirm("למחוק את המסמך?")) return;
    try {
      await api(`/api/documents/${id}`, { method: "DELETE" });
      await loadDocs(lead.clientId);
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function scheduleTask() {
    if (!lead || !sched.dueAt) return;
    const who = lead.fullName || lead.phone || "ליד";
    const title =
      sched.type === "meeting"
        ? `פגישה — ${who}`
        : sched.type === "contract"
          ? `חתימת חוזה — ${who}`
          : `לחזור ל${who}`;
    const channels = [
      sched.email ? "email" : null,
      sched.sms ? "sms" : null,
      sched.whatsapp ? "whatsapp" : null,
    ].filter(Boolean) as string[];
    const targets = [
      sched.toAgent ? "agent" : null,
      sched.toLead ? "lead" : null,
    ].filter(Boolean) as string[];
    setBusy(true);
    setError("");
    try {
      await api("/api/tasks", {
        method: "POST",
        json: {
          leadId: lead.id,
          clientId: lead.clientId,
          assigneeId: lead.assigneeId || null,
          type: sched.type,
          title,
          dueAt: new Date(sched.dueAt).toISOString(),
          durationMin: sched.type === "meeting" ? 60 : null,
          reminderChannels: channels,
          reminderMinutesBefore: Number(sched.minutesBefore) || 0,
          reminderTargets: targets.length ? targets : ["agent"],
        },
      });
      setSched((s) => ({ ...s, dueAt: "" }));
      await load();
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const dirty = Object.keys(edit).length > 0 || Object.keys(customEdit).length > 0;

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/leads/${leadId}`, {
        method: "PATCH",
        json: {
          ...edit,
          ...(Object.keys(customEdit).length ? { data: customEdit } : {}),
        },
      });
      // 🎉 עסקה נסגרה!
      if (
        edit.statusId &&
        statuses.find((s) => s.id === edit.statusId)?.systemKind === "won"
      ) {
        fireConfetti();
      }
      await load();
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy(true);
    try {
      await api(`/api/leads/${leadId}/notes`, { method: "POST", json: { body: note } });
      setNote("");
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  // פעולות מהירות: "אין מענה" / דחיית חזרה — לחיצה אחת, בלי טפסים.
  async function quickAction(action: "no_answer" | "snooze", daysAhead: number) {
    const d = new Date();
    d.setDate(d.getDate() + daysAhead);
    d.setHours(10, 0, 0, 0);
    setBusy(true);
    try {
      await api(`/api/leads/${leadId}/quick`, {
        method: "POST",
        json: { action, followUpAt: d.toISOString() },
      });
      await load();
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteNote(noteId: string) {
    if (!confirm("למחוק את ההערה?")) return;
    try {
      await api(`/api/leads/${leadId}/notes?noteId=${noteId}`, { method: "DELETE" });
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function archive() {
    if (!confirm("להעביר את הליד לארכיון?")) return;
    await api(`/api/leads/${leadId}`, { method: "DELETE" });
    onChanged();
    onClose();
  }

  async function removeForever() {
    if (
      !confirm(
        "למחוק את הליד לצמיתות? פעולה זו אינה הפיכה — ההערות והפעילות יימחקו לגמרי."
      )
    )
      return;
    await api(`/api/leads/${leadId}?hard=true`, { method: "DELETE" });
    onChanged();
    onClose();
  }

  // שיגור חוזר ליעדים החיצוניים — פועל על הפרויקט השמור של הליד. שימושי אחרי
  // שיוך פרויקט בדיעבד (לידים שנוצרו בלי פרויקט ולכן לא שוגרו בזמן אמת).
  async function forwardAgain() {
    if (!confirm("לשגר את הליד שוב ליעדים החיצוניים (n2u / CRM) המשויכים לפרויקט שלו?")) return;
    setBusy(true);
    setForwardMsg(null);
    try {
      const r = await api<{ sent: number; results: { ok: boolean }[] }>(`/api/leads/${leadId}/forward`, {
        method: "POST",
      });
      const total = r.results?.length ?? 0;
      if (total === 0) {
        setForwardMsg({
          kind: "warn",
          text: "אין יעד חיצוני מתאים לליד הזה — ודאו שהוא משויך לפרויקט עם יעד הזרמה מוגדר (n2u / CRM).",
        });
      } else if (r.sent > 0) {
        setForwardMsg({ kind: "ok", text: `הליד שוגר בהצלחה ל-${r.sent} מתוך ${total} יעדים (n2u / CRM).` });
      } else {
        setForwardMsg({
          kind: "err",
          text: `השיגור נכשל בכל ${total} היעדים. בדקו ביומן השיגורים בהגדרות הפרויקט.`,
        });
      }
    } catch (e: any) {
      setForwardMsg({ kind: "err", text: e.message || "שגיאה בשיגור הליד." });
    } finally {
      setBusy(false);
    }
  }

  const data = lead?.data ? JSON.parse(lead.data) : {};
  const val = (k: keyof FullLead) =>
    edit[k] !== undefined ? edit[k] : lead?.[k] ?? "";

  return (
    <div className="fixed inset-0 z-50 flex justify-start">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <aside className="thin-scroll relative h-full w-full max-w-xl overflow-y-auto border-l border-slate-200 bg-white p-6 shadow-2xl">
        {!lead ? (
          <p className="text-sm text-slate-500">{error || "טוען…"}</p>
        ) : (
          <>
            {/* Header */}
            <div className="mb-5 flex items-start justify-between">
              <div>
                <p className="text-xs text-slate-500">
                  ליד #{lead.number} · {formatDateTime(lead.receivedAt)}
                  {lead.source ? ` · ${lead.source.name}` : ""}
                </p>
                <h2 className="mt-1 text-xl font-bold text-slate-800">
                  {lead.fullName ?? "ללא שם"}
                </h2>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {lead.status ? (
                    <Chip color={lead.status.color}>{lead.status.name}</Chip>
                  ) : null}
                  {lead.assignee ? (
                    <Chip color="#818cf8">מטפל: {lead.assignee.name}</Chip>
                  ) : null}
                  {lead.kind === "call" ? (
                    <Chip color="#34d399">ליד טלפוני</Chip>
                  ) : null}
                  {lead.consent ? <Chip color="#38bdf8">הסכמה לדיוור</Chip> : null}
                  {lead.contracts.length > 0 ? (
                    <Chip color="#fbbf24">חוזה חתום</Chip>
                  ) : null}
                  {lead.archived ? <Chip color="#f87171">בארכיון</Chip> : null}
                </div>
              </div>
              <div className="flex gap-1">
                <button
                  onClick={forwardAgain}
                  disabled={busy}
                  title="שגר מחדש ליעדים החיצוניים (n2u / CRM)"
                  className="rounded-lg p-2 text-slate-500 hover:bg-[#3a5bd9]/10 hover:text-[#3a5bd9] disabled:opacity-50"
                >
                  <Icon name="upload" className="h-4 w-4" />
                </button>
                {!lead.archived ? (
                  <button
                    onClick={archive}
                    title="העבר לארכיון"
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-amber-700"
                  >
                    <Icon name="folder" className="h-4 w-4" />
                  </button>
                ) : null}
                <button
                  onClick={removeForever}
                  title="מחק לצמיתות"
                  className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                >
                  <Icon name="trash" className="h-4 w-4" />
                </button>
                <button
                  onClick={onClose}
                  className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                >
                  <Icon name="x" className="h-4 w-4" />
                </button>
              </div>
            </div>

            {forwardMsg ? (
              <div
                className={`mb-3 flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-sm ${
                  forwardMsg.kind === "ok"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : forwardMsg.kind === "warn"
                      ? "border-amber-200 bg-amber-50 text-amber-700"
                      : "border-red-200 bg-red-50 text-red-600"
                }`}
              >
                <span className="flex items-start gap-1.5">
                  <span>{forwardMsg.kind === "ok" ? "✅" : forwardMsg.kind === "warn" ? "⚠️" : "❌"}</span>
                  <span>{forwardMsg.text}</span>
                </span>
                <button
                  onClick={() => setForwardMsg(null)}
                  title="סגירה"
                  className="shrink-0 text-xs opacity-60 hover:opacity-100"
                >
                  ✕
                </button>
              </div>
            ) : null}

            {error ? (
              <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">{error}</div>
            ) : null}

            {/* Archived banner */}
            {lead.archived ? (
              <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
                <span className="text-sm text-amber-700">הליד נמצא בארכיון</span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={async () => {
                    await api(`/api/leads/${leadId}`, { method: "PATCH", json: { archived: false } });
                    await load();
                    onChanged();
                  }}
                >
                  שחזור
                </Button>
              </div>
            ) : null}

            {/* סימון "ליד כפול" — פנימי בלבד; הסטטוס עצמו נשאר "ליד חדש" */}
            {lead.isDuplicate ? (
              <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2">
                <span className="text-sm font-bold text-indigo-700">🔁 ליד כפול</span>
                <span className="text-sm text-indigo-600">
                  {lead.duplicateOfNumber
                    ? `זוהה אוטומטית כפנייה חוזרת של ליד #${lead.duplicateOfNumber} — יש לטפל כליד רגיל`
                    : "זוהה אוטומטית כפנייה חוזרת — יש לטפל כליד רגיל"}
                </span>
              </div>
            ) : null}

            {/* Duplicates alert */}
            {duplicates.length > 0 ? (
              <div className="mb-4 rounded-xl border border-orange-200 bg-orange-50 p-3">
                <p className="mb-2 text-xs font-bold text-orange-700">
                  ⚠️ נמצאו {duplicates.length} לידים נוספים עם אותו טלפון/אימייל
                </p>
                <div className="flex flex-col gap-1.5">
                  {duplicates.map((d) => (
                    <div key={d.id} className="flex items-center gap-2 text-xs text-slate-600">
                      <span className="font-mono text-slate-500">#{d.number}</span>
                      <span>{d.fullName ?? "ללא שם"}</span>
                      <span className="text-slate-600">{formatDateTime(d.receivedAt)}</span>
                      <button
                        className="mr-auto font-bold text-cyan-400 hover:underline"
                        disabled={busy}
                        onClick={async () => {
                          if (!confirm(`למזג את ליד #${d.number} לתוך הליד הנוכחי? ההערות והמשימות יעברו לכאן והכפול יועבר לארכיון.`)) return;
                          try {
                            setBusy(true);
                            await api(`/api/leads/${leadId}/merge`, {
                              method: "POST",
                              json: { otherId: d.id },
                            });
                            await load();
                            onChanged();
                          } catch (e: any) {
                            setError(e.message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        מזג לכאן ←
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Call lead info */}
            {lead.kind === "call" ? (
              <div className="mb-4 space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  <div>
                    <p className="text-slate-500">מתקשר</p>
                    <p dir="ltr" className="mt-0.5 text-right font-bold text-slate-700">{lead.phone ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">מספר פרסומי</p>
                    <p dir="ltr" className="mt-0.5 text-right font-bold text-slate-700">{lead.callAdNumber ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">יעד</p>
                    <p dir="ltr" className="mt-0.5 text-right font-bold text-slate-700">
                      {lead.callTargetNumber ?? "—"}
                      {lead.callTargetName ? ` · ${lead.callTargetName}` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">משך</p>
                    <p className="mt-0.5 font-bold text-emerald-700">{formatDuration(lead.callDurationSec)}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">סטטוס מענה</p>
                    <p className="mt-0.5 font-bold text-emerald-700">{lead.callStatus ?? "—"}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">הודעת מעקב</p>
                    {(() => {
                      const fu = (lead.messages || []).find(
                        (m) => m.channel === "sms" || m.channel === "whatsapp"
                      );
                      if (!fu) return <p className="mt-0.5 font-bold text-slate-500">לא נשלחה</p>;
                      const chan = fu.channel === "sms" ? "SMS" : "וואטסאפ";
                      const st =
                        fu.status === "sent"
                          ? "נשלחה ✓"
                          : fu.status === "failed"
                            ? "נכשלה"
                            : fu.status === "skipped"
                              ? "לא הוגדר"
                              : fu.status;
                      return (
                        <p className="mt-0.5 font-bold text-slate-700">
                          {chan}: {st}
                        </p>
                      );
                    })()}
                  </div>
                </div>

                {lead.callRecordingKey || lead.callRecordingUrl ? (
                  <div>
                    <p className="mb-1 text-xs text-slate-500">הקלטה</p>
                    <audio
                      controls
                      preload="none"
                      src={lead.callRecordingKey ? `/api/recordings/${lead.id}` : lead.callRecordingUrl!}
                      className="w-full"
                    />
                  </div>
                ) : null}

                {!lead.callTranscript &&
                (lead.callRecordingKey || lead.callRecordingUrl) &&
                lead.callTranscriptStatus !== "no_audio" &&
                lead.callTranscriptStatus !== "no_speech" ? (
                  <p className="text-[11px] text-slate-500">
                    {lead.callTranscriptStatus === "failed"
                      ? "⚠️ תמלול נכשל — ננסה שוב בריצה הבאה"
                      : lead.callTranscriptStatus === "pending"
                        ? "⏳ מתמלל את השיחה…"
                        : "⏳ התמלול והסיכום יופקו אוטומטית תוך מספר דקות"}
                  </p>
                ) : null}

                {lead.callSummary ? (
                  <div>
                    <p className="mb-1 text-xs font-bold text-slate-600">סיכום שיחה</p>
                    <div className="whitespace-pre-line rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
                      {lead.callSummary}
                    </div>
                  </div>
                ) : null}

                {lead.callTranscript ? (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-slate-400 hover:text-slate-700">
                      תמלול מלא
                    </summary>
                    <div className="thin-scroll mt-1 max-h-64 overflow-y-auto whitespace-pre-line rounded-lg bg-slate-50 p-2 text-slate-600">
                      {lead.callTranscript}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}

            {/* 🤖 שיחת בוט המכירות — תמלול + מצב + סלוטים (קריאה בלבד) */}
            {convo ? (
              <div className="mb-3 rounded-xl border border-[#3a5bd9]/20 bg-[#3a5bd9]/[0.03] p-3">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-[#3a5bd9]">🤖 שיחת הבוט</span>
                  <span className="rounded-full bg-[#3a5bd9]/10 px-2 py-0.5 text-[11px] font-semibold text-[#3a5bd9]">
                    {BOT_STATE_LABELS[convo.state] ?? convo.state}
                  </span>
                  {convo.optedOut ? (
                    <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-bold text-red-600">
                      ביקש הסרה
                    </span>
                  ) : null}
                  <span className="text-[11px] text-slate-400">{convo.messageCount} הודעות</span>
                </div>

                {Object.keys(convo.slots).length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {Object.entries(convo.slots).map(([k, v]) =>
                      v == null || v === "" ? null : (
                        <span
                          key={k}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600"
                        >
                          <b className="text-slate-500">{BOT_SLOT_LABELS[k] ?? k}:</b> {String(v)}
                        </span>
                      )
                    )}
                  </div>
                ) : null}

                {convo.handoffReason ? (
                  <p className="mb-2 text-[11px] text-amber-700">סיבת העברה לאדם: {convo.handoffReason}</p>
                ) : null}

                {convo.transcript.length > 0 ? (
                  <div className="thin-scroll flex max-h-72 flex-col gap-1.5 overflow-y-auto">
                    {convo.transcript.map((t, i) => {
                      const isLead = t.role === "lead";
                      return (
                        <div key={i} className={`flex ${isLead ? "justify-start" : "justify-end"}`}>
                          <div
                            className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-xs ${
                              isLead
                                ? "border border-slate-200 bg-white text-slate-700"
                                : "bg-[#3a5bd9] text-white"
                            }`}
                          >
                            <div className="whitespace-pre-line">{t.text}</div>
                            <div className={`mt-0.5 text-[9px] ${isLead ? "text-slate-400" : "text-white/70"}`}>
                              {isLead ? "ליד" : "בוט"}
                              {t.at ? ` · ${formatDateTime(t.at)}` : ""}
                              {!isLead && t.note ? ` · ${t.note}` : !isLead && t.sent === false ? " · לא נשלח" : ""}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">אין עדיין הודעות בשיחה.</p>
                )}
              </div>
            ) : null}

            {/* ⚡ פעולות מהירות — לחיצה אחת ללא טפסים */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="text-[11px] font-bold text-slate-500">⚡ מהיר:</span>
              <button
                onClick={() => quickAction("no_answer", 1)}
                disabled={busy}
                title="נרשם בציר הפעילות + נקבעת חזרה אוטומטית למחר 10:00 (הפעמון בטבלה)"
                className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700 transition hover:bg-amber-100"
              >
                ☎️ חייגתי — אין מענה
              </button>
              <span className="mx-1 text-[11px] text-slate-400">דחיית חזרה:</span>
              {[
                { l: "מחר", d: 1 },
                { l: "+2 ימים", d: 2 },
                { l: "שבוע", d: 7 },
              ].map((o) => (
                <button
                  key={o.d}
                  onClick={() => quickAction("snooze", o.d)}
                  disabled={busy}
                  title={`מועד החזרה לליד יעבור ל${o.l} ב-10:00`}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 transition hover:border-[#3a5bd9] hover:text-[#3a5bd9]"
                >
                  {o.l}
                </button>
              ))}
            </div>

            {/* Details form */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="סטטוס">
                <Select
                  value={edit.statusId !== undefined ? edit.statusId : lead.statusId ?? ""}
                  onChange={(e) => setEdit({ ...edit, statusId: e.target.value })}
                >
                  {statuses.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="מטפל בליד">
                <Select
                  value={edit.assigneeId !== undefined ? edit.assigneeId ?? "" : lead.assigneeId ?? ""}
                  onChange={(e) => setEdit({ ...edit, assigneeId: e.target.value || null })}
                >
                  <option value="">ללא מטפל</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </Select>
              </Field>
              {/* פולו-אפ = חוזרים לליד: תזכורת לקבוע מועד, שיוצג כפעמון ביומן הלידים */}
              {(() => {
                const effId = edit.statusId !== undefined ? edit.statusId : lead.statusId ?? "";
                const sName = statuses.find((s) => s.id === effId)?.name ?? "";
                return /follow|פולו|מעקב/i.test(sName) ? (
                  <p className="col-span-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-700">
                    📌 סטטוס פולו-אפ — קבעו למטה ב״תזמון משימה ותזכורת״ מתי לחזור לליד.
                    בטבלת הלידים יופיע פעמון עם מועד החזרה.
                  </p>
                ) : null;
              })()}
              <Field label="שם מלא">
                <Input value={val("fullName") as string} onChange={(e) => setEdit({ ...edit, fullName: e.target.value })} />
              </Field>
              <Field label="טלפון">
                <Input dir="ltr" value={val("phone") as string} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
              </Field>
              <Field label="אימייל">
                <Input dir="ltr" value={val("email") as string} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
              </Field>
              <Field label="עיר">
                <Input value={val("city") as string} onChange={(e) => setEdit({ ...edit, city: e.target.value })} />
              </Field>
              <Field label="ערוץ">
                <Select
                  value={edit.channel !== undefined ? edit.channel : lead.channel ?? ""}
                  onChange={(e) => setEdit({ ...edit, channel: e.target.value })}
                >
                  <option value="">—</option>
                  {CHANNELS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </Select>
              </Field>
              <Field label="קהל">
                <Input value={val("audience") as string} onChange={(e) => setEdit({ ...edit, audience: e.target.value })} />
              </Field>
              <Field label="מודעה">
                <Input value={val("adName") as string} onChange={(e) => setEdit({ ...edit, adName: e.target.value })} />
              </Field>
              {projects.length > 0 ? (
                <Field label="שיוך לפרויקט">
                  <Select
                    value={
                      edit.projectId !== undefined
                        ? edit.projectId ?? ""
                        : lead.projectId ?? ""
                    }
                    onChange={(e) =>
                      setEdit({ ...edit, projectId: e.target.value || null })
                    }
                  >
                    <option value="">ללא פרויקט</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </Select>
                </Field>
              ) : null}
            </div>

            <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={edit.consent !== undefined ? edit.consent : lead.consent}
                onChange={(e) => setEdit({ ...edit, consent: e.target.checked })}
                className="h-4 w-4 rounded border-slate-600 bg-white"
              />
              הסכמה לדיוור
            </label>

            {/* הערות — מוצמדות לפרטי הליד, מתחת לשדה "מודעה" (בקשת הבעלים) */}
            <h3 className="mb-2 mt-5 text-sm font-bold text-slate-600">הערות</h3>
            <form onSubmit={addNote} className="mb-3 flex gap-2">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="כתבו הערה…"
              />
              <Button type="submit" disabled={busy || !note.trim()} size="sm">
                הוספה
              </Button>
            </form>
            <div className="flex flex-col gap-2">
              {lead.notes
                .slice()
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .map((n) => (
                  <div key={n.id} className="group rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-400">💬 {n.authorName}</span>
                      <span className="inline-flex items-center gap-1.5">
                        {formatDateTime(n.createdAt)}
                        <button
                          onClick={() => deleteNote(n.id)}
                          title="מחיקת ההערה"
                          className="rounded p-0.5 text-slate-300 opacity-0 transition group-hover:opacity-100 hover:text-rose-500"
                        >
                          <Icon name="trash" className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    </div>
                    <p className="whitespace-pre-line text-sm text-slate-700">{n.body}</p>
                  </div>
                ))}
              {lead.notes.length === 0 ? (
                <p className="text-xs text-slate-500">אין הערות עדיין.</p>
              ) : null}
            </div>

            {/* טיפוס דירה + בקשת רכישה (נדל"ן) — שיוך הפרויקט עבר לרשת הפרטים */}
            {projects.some((p) => p.units.length > 0) ? (
              <div className="mt-4 rounded-xl border border-cyan-200 bg-cyan-50 p-3">
                <div className="grid grid-cols-[1fr_auto] items-end gap-2">
                  <Field label="טיפוס דירה" hint='מעבר לסטטוס "עסקה" יוריד את הדירה מהמלאי'>
                    <Select
                      value={
                        edit.unitTypeId !== undefined
                          ? edit.unitTypeId ?? ""
                          : lead.unitTypeId ?? ""
                      }
                      onChange={(e) => {
                        const unitId = e.target.value || null;
                        const proj = projects.find((p) =>
                          p.units.some((u) => u.id === unitId)
                        );
                        setEdit({
                          ...edit,
                          unitTypeId: unitId,
                          projectId: proj?.id ?? lead.projectId,
                        });
                      }}
                    >
                      <option value="">—</option>
                      {projects.map((p) => (
                        <optgroup key={p.id} label={p.name}>
                          {p.units.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} ({u.available} זמינות)
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>
                  </Field>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        setBusy(true);
                        await api("/api/purchase-requests", {
                          method: "POST",
                          json: {
                            clientId: lead.clientId,
                            leadId: lead.id,
                            projectId:
                              edit.projectId ?? lead.projectId ?? projects[0]?.id ?? null,
                            unitTypeId: edit.unitTypeId ?? lead.unitTypeId ?? null,
                          },
                        });
                        alert("בקשת רכישה נפתחה ✓");
                      } catch (e: any) {
                        setError(e.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <Icon name="money" className="h-3.5 w-3.5" />
                    בקשת רכישה
                  </Button>
                </div>
              </div>
            ) : null}

            {/* Custom fields */}
            {fields.length > 0 ? (
              <>
                <h3 className="mb-2 mt-5 text-sm font-bold text-slate-600">שדות מותאמים</h3>
                <div className="grid grid-cols-2 gap-3">
                  {fields.map((f) => {
                    const current =
                      customEdit[f.key] !== undefined ? customEdit[f.key] : data[f.key];
                    if (f.fieldType === "boolean") {
                      return (
                        <label key={f.id} className="flex items-center gap-2 text-sm text-slate-600">
                          <input
                            type="checkbox"
                            checked={Boolean(current)}
                            onChange={(e) => setCustomEdit({ ...customEdit, [f.key]: e.target.checked })}
                            className="h-4 w-4 rounded border-slate-600 bg-white"
                          />
                          {f.label}
                        </label>
                      );
                    }
                    if (f.fieldType === "select") {
                      const opts: string[] = f.options ? JSON.parse(f.options) : [];
                      return (
                        <Field key={f.id} label={f.label}>
                          <Select
                            value={current ?? ""}
                            onChange={(e) => setCustomEdit({ ...customEdit, [f.key]: e.target.value })}
                          >
                            <option value="">—</option>
                            {opts.map((o) => (
                              <option key={o} value={o}>{o}</option>
                            ))}
                          </Select>
                        </Field>
                      );
                    }
                    return (
                      <Field key={f.id} label={f.label}>
                        <Input
                          type={f.fieldType === "number" ? "number" : f.fieldType === "date" ? "date" : "text"}
                          value={current ?? ""}
                          onChange={(e) => setCustomEdit({ ...customEdit, [f.key]: e.target.value })}
                        />
                      </Field>
                    );
                  })}
                </div>
              </>
            ) : null}

            {/* תשובות מהטופס — כל נתון שנקלט עם הליד ואין לו שדה מותאם מוגדר.
                מציג אוטומטית תשובות לשאלות של טפסי פייסבוק/דפי נחיתה. */}
            {(() => {
              const defKeys = new Set(fields.map((f) => f.key));
              const EXTRA_LABELS: Record<string, string> = {
                facebook_form: "טופס פייסבוק",
                facebook_page: "עמוד פייסבוק",
                form_name: "שם טופס",
                page_url: "עמוד נחיתה",
              };
              const extras = Object.entries(data).filter(
                ([k, v]) =>
                  !defKeys.has(k) && v !== null && v !== "" && typeof v !== "object"
              );
              if (extras.length === 0) return null;
              const pretty = (s: string) => String(s).replace(/_/g, " ").trim();
              return (
                <>
                  <h3 className="mb-2 mt-5 text-sm font-bold text-slate-600">תשובות מהטופס</h3>
                  <div className="flex flex-col gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    {extras.map(([k, v]) => (
                      <div key={k} className="flex flex-wrap items-baseline gap-2 text-sm">
                        <span className="font-medium text-slate-500">
                          {EXTRA_LABELS[k] ?? pretty(k)}:
                        </span>
                        <span className="text-slate-800">{pretty(String(v))}</span>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}

            {dirty ? (
              <div className="sticky bottom-0 mt-4 flex justify-end gap-2 rounded-xl bg-white/95 py-2">
                <Button variant="ghost" onClick={() => { setEdit({}); setCustomEdit({}); }}>ביטול</Button>
                <Button onClick={save} disabled={busy}>{busy ? "שומר…" : "שמירת שינויים"}</Button>
              </div>
            ) : null}

            {/* Schedule a future task/reminder for this lead */}
            <h3 className="mb-2 mt-6 text-sm font-bold text-slate-600">תזמון משימה ותזכורת</h3>
            <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { v: "callback", l: "לחזור לליד", icon: "phone" },
                  { v: "meeting", l: "פגישה", icon: "calendar" },
                  { v: "contract", l: "תאריך חוזה", icon: "doc" },
                ].map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    onClick={() => setSched({ ...sched, type: o.v })}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition ${
                      sched.type === o.v
                        ? "bg-cyan-500/20 text-cyan-700 ring-1 ring-cyan-500/40"
                        : "bg-slate-100 text-slate-400 hover:text-slate-700"
                    }`}
                  >
                    <Icon name={o.icon} className="h-3.5 w-3.5" />
                    {o.l}
                  </button>
                ))}
              </div>
              <DateTimeQuarter
                value={sched.dueAt}
                onChange={(v) => setSched({ ...sched, dueAt: v })}
                className={`${inputCls} !py-1.5 text-sm`}
              />
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <span>תזכורת ב־</span>
                {[
                  { k: "email", l: "מייל" },
                  { k: "sms", l: "SMS" },
                  { k: "whatsapp", l: "וואטסאפ" },
                ].map((c) => (
                  <label key={c.k} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={(sched as any)[c.k]}
                      onChange={(e) => setSched({ ...sched, [c.k]: e.target.checked })}
                      className="h-3.5 w-3.5 accent-cyan-500"
                    />
                    {c.l}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <span>אל:</span>
                {[
                  { k: "toAgent", l: "הסוכן / אני" },
                  { k: "toLead", l: "הליד" },
                ].map((t) => (
                  <label key={t.k} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={(sched as any)[t.k]}
                      onChange={(e) => setSched({ ...sched, [t.k]: e.target.checked })}
                      className="h-3.5 w-3.5 accent-cyan-500"
                    />
                    {t.l}
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={sched.minutesBefore}
                  onChange={(e) => setSched({ ...sched, minutesBefore: e.target.value })}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600"
                >
                  <option value="0">בזמן עצמו</option>
                  <option value="15">15 דק׳ לפני</option>
                  <option value="60">שעה לפני</option>
                  <option value="180">3 שעות לפני</option>
                  <option value="1440">יום לפני</option>
                </select>
                <Button
                  size="sm"
                  className="mr-auto"
                  disabled={busy || !sched.dueAt || (!sched.email && !sched.sms && !sched.whatsapp)}
                  onClick={scheduleTask}
                >
                  {busy ? "קובע…" : "קביעה + תזכורת"}
                </Button>
              </div>
            </div>

            {/* Open tasks linked to this lead */}
            {lead.tasks.length > 0 ? (
              <>
                <h3 className="mb-2 mt-6 text-sm font-bold text-slate-600">משימות פתוחות</h3>
                <div className="flex flex-col gap-1.5">
                  {lead.tasks.map((t) => (
                    <div key={t.id} className="group flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600">
                      <Icon name={t.type === "meeting" ? "calendar" : "tasks"} className="h-3.5 w-3.5 text-cyan-400" />
                      {t.title}
                      <span className="mr-auto text-slate-500">{formatDateTime(t.dueAt)}</span>
                      <button
                        onClick={async () => {
                          if (!confirm("לבטל את המשימה והתזכורת? האירוע יימחק גם מהיומן.")) return;
                          try {
                            await api(`/api/tasks/${t.id}`, { method: "DELETE" });
                            await load();
                          } catch (e: any) {
                            setError(e.message);
                          }
                        }}
                        title="ביטול המשימה והתזכורת"
                        className="rounded p-0.5 text-slate-300 transition hover:text-rose-500"
                      >
                        <Icon name="trash" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : null}

            {/* מסמכי עסקה — ת"ז, בקשת רכישה, חוזה. נשמרים על הליד. */}
            <h3 className="mb-2 mt-6 text-sm font-bold text-slate-600">מסמכים 📁</h3>
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <select
                  value={docCat}
                  onChange={(e) => setDocCat(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600"
                >
                  {LEAD_DOC_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
                <label className={`cursor-pointer rounded-lg bg-[#3a5bd9] px-3 py-1.5 text-xs font-medium text-white transition hover:bg-[#2f4bc0] ${docBusy ? "opacity-50" : ""}`}>
                  {docBusy ? "מעלה…" : "העלאת קבצים ⤴"}
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    disabled={docBusy}
                    onChange={(e) => { uploadDocs(e.target.files); e.target.value = ""; }}
                  />
                </label>
                <span className="text-[11px] text-slate-400">עד 100MB לקובץ</span>
              </div>
              {docs.length === 0 ? (
                <p className="py-2 text-center text-xs text-slate-400">
                  אין מסמכים עדיין — בחרו סוג והעלו (ת״ז, בקשת רכישה, חוזה…)
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {docs.map((d) => (
                    <div key={d.id} className="flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                      <Icon name="doc" className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
                      <a
                        href={`/api/files/${d.id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate font-medium text-slate-700 hover:text-[#3a5bd9] hover:underline"
                        title="פתיחה/הורדה"
                      >
                        {d.fileName}
                      </a>
                      <Chip color="#fb923c">{documentCategoryLabel(d.category)}</Chip>
                      <span className="mr-auto whitespace-nowrap text-slate-400">
                        {d.uploadedBy?.name ? `${d.uploadedBy.name} · ` : ""}{formatDateTime(d.createdAt)}
                      </span>
                      <button onClick={() => deleteDoc(d.id)} title="מחיקה" className="text-slate-400 transition hover:text-rose-500">
                        <Icon name="trash" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* שיחת וואטסאפ מול הליד */}
            <LeadWhatsappChat leadId={lead.id} hasPhone={Boolean(lead.phone)} clientId={lead.clientId} />

            {/* לוח שליחות — מה נשלח מהליד (וואטסאפ/SMS/מייל), למי ובאיזה סטטוס */}
            <DeliveryBoard
              leadId={lead.id}
              messages={lead.messages || []}
              leadPhone={lead.phone}
              leadEmail={lead.email}
              assignee={lead.assignee}
              onResent={load}
            />

            {/* ציר פעילות (ההערות עברו למעלה, מתחת לפרטי הליד) */}
            <h3 className="mb-2 mt-6 text-sm font-bold text-slate-600">
              ציר פעילות
            </h3>
            <div className="flex flex-col gap-2">
              {lead.activities
                .slice()
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .map((a, i) => (
                  <div key={`a${i}`} className="flex items-center gap-2 px-3 py-1 text-xs">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-500/60" />
                    <span className="text-slate-400">
                      <b className="text-slate-600">{ACTIVITY_LABELS[a.kind] ?? a.kind}</b>
                      {a.fromValue || a.toValue ? (
                        <>
                          {": "}
                          {a.fromValue ? `${a.fromValue} ← ` : ""}
                          <b className="text-slate-600">{a.toValue ?? ""}</b>
                        </>
                      ) : null}
                      {a.note ? ` · ${a.note}` : ""}
                      {` · ${a.actorName}`}
                    </span>
                    <span className="mr-auto whitespace-nowrap text-slate-600">
                      {formatDateTime(a.createdAt)}
                    </span>
                  </div>
                ))}
              {lead.activities.length === 0 ? (
                <p className="text-xs text-slate-600">אין פעילות עדיין.</p>
              ) : null}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

// שיחת וואטסאפ דו-כיוונית מול הליד — שליחה מכאן, תשובות הליד נכנסות אוטומטית
// (webhook של Green API מזהה את מספר הטלפון). מתרענן כל 12 שניות כשהכרטיס פתוח.
function LeadWhatsappChat({ leadId, hasPhone, clientId }: { leadId: string; hasPhone: boolean; clientId?: string }) {
  const [messages, setMessages] = useState<
    { id: string; direction: string; body: string; authorName: string | null; mediaUrl: string | null; mediaName: string | null; createdAt: string }[]
  >([]);
  const [configured, setConfigured] = useState(true);
  const [enabled, setEnabled] = useState(false); // מתג ראשי בהגדרות המשרד (ברירת מחדל: כבוי)
  const [templates, setTemplates] = useState<{ id: string; name: string; body: string }[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await api<{ messages: typeof messages; configured: boolean; enabled?: boolean }>(
        `/api/leads/${leadId}/whatsapp`
      );
      setMessages(d.messages);
      setConfigured(d.configured);
      setEnabled(Boolean(d.enabled));
    } catch {
      /* שקט — רענון הבא */
    }
  }, [leadId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 12000);
    return () => clearInterval(t);
  }, [load]);

  // 📋 תבניות הודעה מהירות של הלקוח — נטענות לתיבת הטקסט בבחירה.
  useEffect(() => {
    if (!clientId) return;
    api<{ templates: { id: string; name: string; body: string }[] }>(`/api/templates?clientId=${clientId}`)
      .then((d) => setTemplates(d.templates))
      .catch(() => {});
  }, [clientId]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ message: (typeof messages)[number] }>(
        `/api/leads/${leadId}/whatsapp`,
        { method: "POST", json: { body: text.trim() } }
      );
      setMessages((m) => [...m, r.message]);
      setText("");
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  // מוסתר כשאין טלפון או כשהפיצ'ר כבוי בהגדרות המשרד.
  if (!hasPhone || !enabled) return null;

  return (
    <div className="mt-6">
      <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-slate-600">
        <Icon name="whatsapp" className="h-4 w-4 text-emerald-500" />
        וואטסאפ עם הליד
      </h3>
      {!configured ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
          הודעות ללידים יוצאות רק מהמספר של הלקוח — וללקוח הזה עוד לא חובר מופע וואטסאפ.
          חיבור: הגדרות הלקוח ⟵ אינטגרציות ⟵ וואטסאפ ייעודי.
        </p>
      ) : (
        <div className="rounded-xl border border-slate-200">
          {messages.length > 0 ? (
            <div className="thin-scroll flex max-h-64 flex-col gap-1.5 overflow-y-auto p-3">
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-sm ${
                      m.direction === "out"
                        ? "rounded-bl-sm bg-emerald-100 text-slate-800"
                        : "rounded-br-sm border border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                    {m.mediaUrl ? (
                      <a href={m.mediaUrl} target="_blank" className="text-xs text-cyan-600 hover:underline">
                        📎 {m.mediaName || "קובץ מצורף"}
                      </a>
                    ) : null}
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {m.direction === "out" ? (m.authorName ?? "המשרד") + " · " : ""}
                      {formatDateTime(m.createdAt)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="p-3 text-center text-xs text-slate-400">
              אין הודעות עדיין — שלחו את הראשונה 👇 (תשובות הליד יופיעו כאן אוטומטית)
            </p>
          )}
          <form onSubmit={send} className="flex gap-2 border-t border-slate-100 p-2">
            {templates.length > 0 ? (
              <select
                value=""
                onChange={(e) => {
                  const t = templates.find((x) => x.id === e.target.value);
                  if (t) setText(t.body);
                  e.target.value = "";
                }}
                title="תבנית מוכנה — נטענת לתיבה, אפשר לערוך לפני שליחה"
                className="w-9 shrink-0 rounded-lg border border-slate-300 bg-white px-1 py-1 text-sm text-slate-600"
              >
                <option value="">📋</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            ) : null}
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="כתבו הודעה לליד…"
            />
            <Button type="submit" size="sm" disabled={busy || !text.trim()}>
              {busy ? "שולח…" : "שליחה"}
            </Button>
          </form>
          {err ? <p className="px-3 pb-2 text-xs text-red-600">{err}</p> : null}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// לוח שליחות — לצפייה בלבד. כל הודעה שיצאה מהליד (וואטסאפ / SMS / מייל):
// מה נשלח, למי (הליד עצמו / המשווק המשויך / צוות), סטטוס מסירה ושגיאה.
// הנמען מזוהה לפי השוואת מספר/מייל לליד ולמשווק — בלי שדה נוסף ב-DB.
// ---------------------------------------------------------------------------
const CHANNEL_META: Record<string, { icon: string; label: string }> = {
  whatsapp: { icon: "💬", label: "וואטסאפ" },
  sms: { icon: "📱", label: "SMS" },
  email: { icon: "✉️", label: "מייל" },
};
const DELIVERY_STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: "נשלח ✓", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  pending: { label: "ממתין ⏳", cls: "border-amber-200 bg-amber-50 text-amber-700" },
  failed: { label: "נכשל ✗", cls: "border-red-200 bg-red-50 text-red-600" },
  skipped: { label: "דולג", cls: "border-slate-200 bg-slate-50 text-slate-500" },
};
const MESSAGE_KIND_LABELS: Record<string, string> = {
  automation: "אוטומציה",
  reminder: "תזכורת",
  broadcast: "דיוור",
  system: "הודעת מערכת",
  chat: "שיחה עם הליד",
};
function phoneDigits(s?: string | null): string {
  return (s ?? "").replace(/\D/g, "").replace(/^972/, "0");
}
function DeliveryBoard({
  leadId,
  messages,
  leadPhone,
  leadEmail,
  assignee,
  onResent,
}: {
  leadId: string;
  messages: FullLead["messages"];
  leadPhone: string | null;
  leadEmail: string | null;
  assignee: FullLead["assignee"];
  onResent?: () => void;
}) {
  const [resending, setResending] = useState(false);
  const [resendMsg, setResendMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const hasMarketerWa = Boolean(assignee?.whatsappPhone);

  async function resendToMarketer() {
    setResending(true);
    setResendMsg(null);
    try {
      const r = await api<{ marketer?: string }>(`/api/leads/${leadId}/notify-marketer`, {
        method: "POST",
      });
      setResendMsg({ kind: "ok", text: `נשלח שוב למשווק${r.marketer ? ` · ${r.marketer}` : ""} ✓` });
      onResent?.();
    } catch (e: any) {
      setResendMsg({ kind: "err", text: e.message || "שגיאה בשליחה למשווק" });
    } finally {
      setResending(false);
    }
  }
  const recipient = (m: FullLead["messages"][number]) => {
    const to = m.to ?? "";
    const td = phoneDigits(to);
    if (leadEmail && to.toLowerCase() === leadEmail.toLowerCase()) return "לליד";
    if (td && leadPhone && td === phoneDigits(leadPhone)) return "לליד";
    // וואטסאפ המשווק עשוי להכיל כמה מספרים (מופרדים בפסיק) — מתאימים לכל אחד מהם.
    const waMatch =
      !!td &&
      (assignee?.whatsappPhone || "")
        .split(/[,;\n]+/)
        .map((p) => phoneDigits(p))
        .some((p) => p && p === td);
    if (assignee && td && (waMatch || td === phoneDigits(assignee.phone))) {
      return `למשווק · ${assignee.name}`;
    }
    if (to.endsWith("@g.us")) return "לקבוצת וואטסאפ";
    return "לצוות";
  };
  const summary = (["whatsapp", "sms", "email"] as const).map((ch) => {
    const ms = messages.filter((m) => m.channel === ch);
    return {
      ch,
      total: ms.length,
      sent: ms.filter((m) => m.status === "sent").length,
      failed: ms.filter((m) => m.status === "failed").length,
      pending: ms.filter((m) => m.status === "pending").length,
    };
  });
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString("he-IL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-600">📡 לוח שליחות</h3>
        <Button
          variant="ghost"
          size="sm"
          disabled={resending || !hasMarketerWa}
          title={
            hasMarketerWa
              ? "שליחה חוזרת של התראת הליד לוואטסאפ המשווק המשויך"
              : "למשווק המשויך אין מספר וואטסאפ להתראות (או שאין משווק משויך)"
          }
          onClick={resendToMarketer}
        >
          <Icon name="whatsapp" className="h-3.5 w-3.5" />
          {resending ? "שולח…" : "שלח שוב למשווק"}
        </Button>
      </div>
      {resendMsg ? (
        <p className={`mb-2 text-xs ${resendMsg.kind === "ok" ? "text-emerald-600" : "text-red-600"}`}>
          {resendMsg.text}
        </p>
      ) : null}
      <div className="mb-2 flex flex-wrap gap-2">
        {summary.map((s) => (
          <span
            key={s.ch}
            className={`rounded-full border px-2.5 py-0.5 text-xs ${
              s.total === 0
                ? "border-slate-200 text-slate-400"
                : s.failed
                  ? "border-red-200 bg-red-50 text-red-600"
                  : s.pending && !s.sent
                    ? "border-amber-200 bg-amber-50 text-amber-700"
                    : "border-emerald-200 bg-emerald-50 text-emerald-700"
            }`}
          >
            {CHANNEL_META[s.ch].icon} {CHANNEL_META[s.ch].label}:{" "}
            {s.total === 0
              ? "לא נשלח"
              : [
                  s.sent ? `${s.sent} נשלחו` : "",
                  s.pending ? `${s.pending} ממתינים` : "",
                  s.failed ? `${s.failed} נכשלו` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </span>
        ))}
      </div>
      {messages.length === 0 ? (
        <p className="text-xs text-slate-500">עדיין לא נשלחו הודעות מהליד הזה.</p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          {messages.map((m) => {
            const st = DELIVERY_STATUS[m.status] ?? { label: m.status, cls: "border-slate-200 text-slate-500" };
            const ch = CHANNEL_META[m.channel] ?? { icon: "📨", label: m.channel };
            const tail = phoneDigits(m.to).slice(-4) || (m.to ?? "").slice(-8);
            return (
              <div
                key={m.id}
                className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-1.5 text-xs last:border-b-0"
              >
                <span title={ch.label}>{ch.icon}</span>
                <span className="font-medium text-slate-700">
                  {m.subject || MESSAGE_KIND_LABELS[m.kind] || m.kind}
                </span>
                <span className="text-slate-400">
                  {recipient(m)}
                  {tail ? ` (…${tail})` : ""}
                </span>
                <span className={`rounded-full border px-2 py-0.5 ${st.cls}`}>{st.label}</span>
                {m.error ? (
                  <span className="text-red-500" title={m.error}>
                    {m.error.slice(0, 70)}
                  </span>
                ) : null}
                <span className="mr-auto whitespace-nowrap text-slate-500">{fmt(m.sentAt || m.createdAt)}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
