import { hasModule, type ModuleKey } from "./modules";
import { effectiveAdminModules } from "./adminModules";
import type { SessionUser } from "./auth";

// ---------------------------------------------------------------------------
// Navigation definitions for both sides. Client-side items are filtered by
// the client's enabled modules — adding a module never touches the shell.
// ---------------------------------------------------------------------------

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  module?: ModuleKey; // client-side module gate
  adminModule?: string; // agency-side module gate (per-staff permission)
  managerOnly?: boolean; // agency-side: visible only to managers (not staff)
}

export const ADMIN_NAV: NavItem[] = [
  { href: "/admin", label: "סקירה כללית", icon: "home" },
  { href: "/admin/clients", label: "לקוחות", icon: "users", adminModule: "clients" },
  { href: "/admin/leads", label: "כל הלידים", icon: "leads", adminModule: "clients" },
  { href: "/admin/tasks", label: "משימות", icon: "tasks", adminModule: "tasks" },
  { href: "/admin/calendar", label: "לוח שנה", icon: "calendar", adminModule: "calendar" },
  { href: "/admin/documents", label: "מסמכים", icon: "folder", adminModule: "documents" },
  { href: "/admin/quotes", label: "הצעות מחיר", icon: "money", adminModule: "quotes" },
  { href: "/admin/payments", label: "תשלומים", icon: "chart", adminModule: "payments" },
  { href: "/admin/studio", label: "סטודיו", icon: "edit", adminModule: "studio" },
  { href: "/admin/meetings", label: "סיכומי פגישות", icon: "note", adminModule: "meetings" },
  { href: "/admin/shoots", label: "ימי צילום", icon: "camera", adminModule: "shoots" },
  { href: "/admin/organic", label: "קידום אורגני", icon: "chart", adminModule: "organic" },
  { href: "/admin/assets", label: "נכסים דיגיטליים", icon: "building", adminModule: "assets" },
  { href: "/admin/messages", label: "הודעות", icon: "megaphone", adminModule: "messages" },
  { href: "/admin/social", label: "תיבת מענה", icon: "mail", adminModule: "social" },
  { href: "/admin/social-content", label: "תוכן סושיאל", icon: "megaphone", adminModule: "social-content" },
  { href: "/admin/feedback", label: "משוב", icon: "note", managerOnly: true },
  { href: "/admin/health", label: "בריאות מערכת", icon: "check", managerOnly: true },
  { href: "/admin/settings", label: "הגדרות", icon: "settings", adminModule: "settings" },
  { href: "/admin/profile", label: "החשבון שלי", icon: "users" },
];

// סינון ניווט המשרד לפי הרשאות המשתמש: מודולים (מנהל → הכל; עובד → מותרים בלבד)
// + פריטים "managerOnly" שמוצגים למנהל בלבד.
export function adminNavFor(user: SessionUser): NavItem[] {
  const allowed = new Set(effectiveAdminModules(user));
  const isManager = user.adminRole === "manager";
  return ADMIN_NAV.filter(
    (item) =>
      (!item.managerOnly || isManager) &&
      (!item.adminModule || allowed.has(item.adminModule))
  );
}

const CLIENT_NAV: (NavItem & { agentBlocked?: boolean })[] = [
  { href: "/app", label: "סקירה כללית", icon: "home" },
  { href: "/app/leads", label: "לידים", icon: "leads", module: "leads" },
  { href: "/app/projects", label: "פרויקטים", icon: "building", module: "projects" },
  { href: "/app/marketers", label: "משווקים", icon: "users", module: "projects" },
  { href: "/app/gantt", label: "תוכנית עבודה", icon: "calendar" },
  { href: "/app/purchases", label: "בקשות רכישה", icon: "money", module: "purchases" },
  { href: "/app/tasks", label: "משימות", icon: "tasks", module: "tasks" },
  { href: "/app/calendar", label: "לוח שנה", icon: "calendar", module: "tasks" },
  { href: "/app/reports", label: "דוחות", icon: "chart", module: "budgets" },
  { href: "/app/payments", label: "תשלומים", icon: "money" },
  { href: "/app/seo", label: "SEO", icon: "search", module: "seo" },
  { href: "/app/broadcasts", label: "הודעות תפוצה", icon: "megaphone", module: "broadcasts", agentBlocked: true },
  { href: "/app/documents", label: "מסמכים", icon: "folder", module: "documents" },
  { href: "/app/studio", label: "עיצובים לאישור", icon: "edit" },
  { href: "/app/meetings", label: "סיכומי פגישות", icon: "note", agentBlocked: true },
  { href: "/app/settings", label: "הגדרות", icon: "settings", agentBlocked: true },
  { href: "/app/profile", label: "החשבון שלי", icon: "users" },
];

// נתיבים שמשווק (isAgent) רשאי לראות — לידים והפרויקטים שלו + כלי העבודה
// האישיים (לוח משימות ולוח שנה — נפתחו 2026-08-31 לבקשת הבעלים).
const MARKETER_PATHS = new Set([
  "/app",
  "/app/leads",
  "/app/projects",
  "/app/tasks",
  "/app/calendar",
  "/app/profile",
]);

// Navigation reflects the permission model. A marketer (isAgent) is scoped to
// their leads + assigned projects only; the owner sees the full client.
export function clientNavFor(clientType: string, isAgent = false): NavItem[] {
  return CLIENT_NAV.filter((item) => {
    if (item.module && !hasModule(clientType, item.module)) return false;
    if (isAgent) return MARKETER_PATHS.has(item.href);
    return true;
  });
}
