import { PageHeader } from "@/components/ui";
import { requireAdminModule } from "@/lib/adminModules";
import AdminLeadsView from "@/components/leads/AdminLeadsView";

export const dynamic = "force-dynamic";

// תצוגת-על של כל הלידים מכל הלקוחות (רמת המשרד). מגודר במודול "clients".
export default async function AdminLeadsPage() {
  await requireAdminModule("clients");
  return (
    <>
      <PageHeader
        title="כל הלידים"
        subtitle="כל הלידים מכל הלקוחות במקום אחד — סינון, חיפוש וייצוא"
      />
      <AdminLeadsView />
    </>
  );
}
