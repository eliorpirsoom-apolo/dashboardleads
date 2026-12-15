import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import UsersManager from "@/components/settings/UsersManager";
import ClientConnectionsHub from "@/components/settings/ClientConnectionsHub";
import SocialKnowledgeCard from "@/components/settings/SocialKnowledgeCard";
import LeadWebhooksCard from "@/components/settings/LeadWebhooksCard";
import StatusEditor from "@/components/settings/StatusEditor";
import CustomFieldsEditor from "@/components/settings/CustomFieldsEditor";
import AutomationsManager from "@/components/settings/AutomationsManager";
import WhatsappModeCard from "@/components/settings/WhatsappModeCard";
import IntegrationsCard from "@/components/settings/IntegrationsCard";
import IntakeLogCard from "@/components/settings/IntakeLogCard";
import ClientEditCard from "./ClientEditCard";
import MessagingPermsCard from "@/components/settings/MessagingPermsCard";
import { parseMsgConfig } from "@/lib/messagingConfig";

export const dynamic = "force-dynamic";

// Admin settings for a client: profile, users, intake sources, statuses, fields.
export default async function ClientSettingsPage({
  params,
}: {
  params: { id: string };
}) {
  const client = await prisma.client.findUnique({
    where: { id: params.id },
    include: {
      users: {
        select: {
          id: true, email: true, name: true, isAgent: true,
          active: true, phone: true, whatsappPhone: true, lastLoginAt: true, googleId: true,
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!client) notFound();

  return (
    <div className="flex flex-col gap-4">
      <ClientEditCard
        client={{
          id: client.id,
          name: client.name,
          type: client.type,
          company: client.company,
          companyId: client.companyId,
          contactName: client.contactName,
          contactEmail: client.contactEmail,
          contactPhone: client.contactPhone,
          color: client.color,
          notes: client.notes,
          active: client.active,
          autoAssignLeads: client.autoAssignLeads,
          logoKey: client.logoKey,
          birthday: client.birthday,
        }}
      />
      <UsersManager clientId={client.id} users={client.users} />
      <ClientConnectionsHub clientId={client.id} />
      <SocialKnowledgeCard clientId={client.id} />
      <LeadWebhooksCard clientId={client.id} />
      <StatusEditor clientId={client.id} />
      <CustomFieldsEditor clientId={client.id} />
      <WhatsappModeCard
        clientId={client.id}
        mode={client.whatsappMode === "project" ? "project" : "client"}
      />
      <AutomationsManager
        clientId={client.id}
        whatsappMode={client.whatsappMode === "project" ? "project" : "client"}
      />
      <MessagingPermsCard
        clientId={client.id}
        allowed={parseMsgConfig(client.messagingConfig).allowed}
      />
      <IntegrationsCard
        clientId={client.id}
        clientType={client.type}
        whatsappMode={client.whatsappMode === "project" ? "project" : "client"}
      />
      <IntakeLogCard clientId={client.id} />
    </div>
  );
}
