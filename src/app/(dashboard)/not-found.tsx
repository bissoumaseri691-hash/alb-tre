import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/page";

/** Page ou demande introuvable (ou inaccessible : même réponse, on ne révèle rien). */
export default function DashboardNotFound() {
  return (
    <div className="page-container" data-size="narrow">
      <EmptyState
        title="Page introuvable"
        description="Cette page n'existe pas ou vous n'y avez pas accès."
        action={<ButtonLink href="/pipeline">Retour au pipeline</ButtonLink>}
      />
    </div>
  );
}
