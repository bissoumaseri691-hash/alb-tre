import type { Metadata } from "next";
import { IconCalendar } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/page";
import { requireUser } from "@/lib/dashboard/context";

export const metadata: Metadata = { title: "Interventions" };

/** Écran pas encore construit : la page existe pour que le menu ne mène jamais à une erreur. */
export default async function InterventionsPage() {
  await requireUser();
  return (
    <div className="page-container">
      <PageHeader title="Interventions" description="Planning, check-list et photos des interventions" />
      <EmptyState icon={<IconCalendar />} title="Bientôt disponible" description="Cet écran arrive avec la phase 3 (interventions et suivi qualité)." />
    </div>
  );
}
