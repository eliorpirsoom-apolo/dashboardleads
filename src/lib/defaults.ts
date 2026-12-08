import type { Prisma, PrismaClient } from "@prisma/client";

// Default lead statuses created for every new client (they can edit freely).
export const DEFAULT_STATUSES = [
  { name: "חדש", color: "#38bdf8", order: 0, systemKind: "new", isDefault: true },
  { name: "בטיפול", color: "#f59e0b", order: 1, systemKind: "in_progress", isDefault: false },
  { name: "נקבעה פגישה", color: "#a78bfa", order: 2, systemKind: "in_progress", isDefault: false },
  { name: "בקשת רכישה", color: "#fb923c", order: 3, systemKind: "in_progress", isDefault: false },
  { name: "עסקה", color: "#34d399", order: 4, systemKind: "won", isDefault: false },
  { name: "אבוד", color: "#f87171", order: 5, systemKind: "lost", isDefault: false },
] as const;

type Db = PrismaClient | Prisma.TransactionClient;

// Seed the global template table from the hardcoded defaults the first time it
// is needed (new install / local dev where the migration seed didn't run).
// Idempotent: no-op once the table has any row. Duplicate-name races are
// swallowed by the unique("name") constraint.
export async function ensureDefaultStatusTemplate(db: Db) {
  const count = await db.defaultLeadStatus.count();
  if (count > 0) return;
  for (const s of DEFAULT_STATUSES) {
    await db.defaultLeadStatus.create({ data: { ...s } }).catch(() => {});
  }
}

// Statuses created for a brand-new client: the editable global template if one
// exists, otherwise the hardcoded defaults as a safety fallback.
export async function createDefaultStatuses(db: Db, clientId: string) {
  const template = await db.defaultLeadStatus.findMany({ orderBy: { order: "asc" } });
  const rows: Array<{ name: string; color: string; order: number; systemKind: string; isDefault: boolean }> =
    template.length
      ? template.map((t) => ({ name: t.name, color: t.color, order: t.order, systemKind: t.systemKind, isDefault: t.isDefault }))
      : DEFAULT_STATUSES.map((s) => ({ ...s }));
  for (const s of rows) {
    await db.leadStatus.create({ data: { ...s, clientId } });
  }
}

export const SYSTEM_KINDS = [
  { value: "new", label: "חדש" },
  { value: "in_progress", label: "בטיפול" },
  { value: "won", label: "עסקה (מוריד מהמלאי בנדל\"ן)" },
  { value: "lost", label: "אבוד" },
  { value: "duplicate", label: "כפול (זיהוי אוטומטי)" },
] as const;

export const DOCUMENT_CATEGORIES = [
  { value: "agreement", label: "הסכם עבודה / הצעת מחיר" },
  { value: "invoice", label: "חשבוניות ומסמכים" },
  { value: "receipt_facebook", label: "קבלות פייסבוק" },
  { value: "receipt_google", label: "קבלות גוגל" },
  { value: "floor_plan", label: "תוכניות דירה" },
  { value: "contract", label: "חוזים" },
  { value: "logo", label: "לוגו" },
  { value: "other", label: "אחר" },
] as const;

// קטגוריות פיננסיות שמגיעות מ-SUMIT (בנוסף לקטגוריות ההעלאה הידניות).
export const FINANCIAL_CATEGORY_LABELS: Record<string, string> = {
  tax_invoice_receipt: "חשבוניות מס/קבלה",
  tax_invoice: "חשבוניות מס",
  receipt: "קבלות",
  credit_invoice: "חשבוניות זיכוי",
  donation_receipt: "קבלות תרומה",
  proforma: "חשבונות עסקה",
  payment_request: "דרישות תשלום",
  order: "הזמנות",
  proposal: "הצעות מחיר",
  financial_other: "מסמכים פיננסיים",
};

// מסמכי ליד — מועלים מכרטיס הליד (בקשת רכישה, חוזה וכו').
export const LEAD_DOC_CATEGORIES = [
  { value: "id_card", label: "תעודת זהות" },
  { value: "purchase_request", label: "בקשת רכישה" },
  { value: "contract", label: "חוזה" },
  { value: "approval", label: "אישור עקרוני/משכנתא" },
  { value: "other", label: "אחר" },
] as const;

export function documentCategoryLabel(value: string): string {
  return (
    DOCUMENT_CATEGORIES.find((c) => c.value === value)?.label ??
    LEAD_DOC_CATEGORIES.find((c) => c.value === value)?.label ??
    FINANCIAL_CATEGORY_LABELS[value] ??
    value
  );
}

export const CHANNELS = [
  { value: "facebook", label: "פייסבוק" },
  { value: "google", label: "גוגל" },
  { value: "landing", label: "דף נחיתה" },
  { value: "organic", label: "אורגני" },
  { value: "phone", label: "טלפון" },
  { value: "whatsapp", label: "וואטסאפ" },
  { value: "referral", label: "הפניה" },
  { value: "other", label: "אחר" },
] as const;

export function channelLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return CHANNELS.find((c) => c.value === value)?.label ?? value;
}
