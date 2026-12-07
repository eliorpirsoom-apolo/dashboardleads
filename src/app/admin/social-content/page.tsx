import { prisma } from "@/lib/prisma";
import { requireAdminModule } from "@/lib/adminModules";
import SocialContentBoard from "@/components/social/SocialContentBoard";

export const dynamic = "force-dynamic";

// מודול "תוכן סושיאל" — פנימי למשרד: מעקב התוכן שעולה לעמודי הלקוחות.
export default async function SocialContentPage() {
  await requireAdminModule("social-content");
  const clients = await prisma.client.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return (
    <div className="theme-light -mx-4 -my-6 min-h-screen px-4 py-6 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-800">📣 תוכן סושיאל</h1>
        <p className="mt-1 text-sm text-slate-500">
          מעקב התוכן שעולה לעמודי הפייסבוק, האינסטגרם והטיקטוק של הלקוחות — פנימי למשרד
        </p>
      </div>
      <SocialContentBoard clients={clients} />
    </div>
  );
}
