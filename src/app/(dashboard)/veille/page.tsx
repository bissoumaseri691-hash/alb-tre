import type { Metadata } from "next";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { IconSearch } from "@/components/ui/icons";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import { getDb } from "@/db";
import { requirePermission } from "@/lib/dashboard/context";
import { formatDateTime } from "@/lib/dashboard/format";
import { listProspects } from "@/lib/dashboard/veille";
import { callProspectAction, dismissProspectAction } from "./actions";

export const metadata: Metadata = { title: "Veille B2B" };

const SOURCE_LABELS = {
  veille_boamp: "Marché public (BOAMP)",
  veille_bodacc: "Nouvelle société (BODACC)",
  veille_rnic: "Syndic de copropriétés (registre national)",
} as const;

/** Prospects trouvés chaque matin par l'agent 5 (marchés publics, sociétés nouvelles de la zone). */
export default async function VeillePage() {
  await requirePermission("leads:view_all");
  const prospects = await listProspects(getDb());
  return (
    <div className="page-container" data-size="narrow">
      <PageHeader
        title="Veille B2B"
        description="Chaque matin, l'agent 5 lit le BOAMP (marchés publics de nettoyage) et le BODACC (sociétés créées dans la zone) ; chaque mois, le registre des copropriétés (syndics professionnels de la zone). Il les note et vous les présente, sans jamais contacter personne : à vous de décider."
      />
      {prospects.length === 0 ? (
        <EmptyState icon={<IconSearch />} title="Aucun prospect en attente" description="Les prochains arriveront demain matin, si l'agent 5 est allumé (écran Agents)." />
      ) : (
        <ul className="flex flex-col gap-4">
          {prospects.map((p) => (
            <li key={p.id}>
              <Card
                title={p.name}
                description={[SOURCE_LABELS[p.source], p.city, p.distanceKm !== null ? `${p.distanceKm} km` : null, `paru le ${formatDateTime(p.publishedAt).split(" à ")[0]}`]
                  .filter(Boolean)
                  .join(" · ")}
                actions={<Badge tone={(p.score ?? 0) >= 70 ? "success" : (p.score ?? 0) >= 40 ? "info" : "neutral"}>{p.score !== null ? `${p.score} / 100` : "Non noté"}</Badge>}
              >
                <div className="flex flex-col gap-2 text-sm">
                  {p.summary ? <p className="[overflow-wrap:anywhere]">{p.summary}</p> : null}
                  {p.reason ? <p className="text-muted-foreground">Avis de l&apos;IA : {p.reason}</p> : null}
                  <p className="flex flex-wrap gap-3 text-muted-foreground">
                    {p.windows ? <Badge tone="info">Vitres mentionnées</Badge> : null}
                    {p.deadline ? <span>Réponse avant le {formatDateTime(new Date(p.deadline))}</span> : null}
                    {p.url ? (
                      <a href={p.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                        Voir l&apos;annonce officielle
                      </a>
                    ) : null}
                  </p>
                  <div className="mt-2 grid gap-3 sm:grid-cols-[auto_1fr]">
                    <ActionForm action={callProspectAction} submitLabel="À appeler" submitVariant="primary">
                      <input type="hidden" name="leadId" value={p.id} />
                    </ActionForm>
                    <ActionForm action={dismissProspectAction} submitLabel="Écarter" submitVariant="secondary">
                      <input type="hidden" name="leadId" value={p.id} />
                      <input name="motif" className="control" required minLength={3} maxLength={500} placeholder="Motif (ex. : trop loin, pas de locaux)" aria-label="Motif" />
                    </ActionForm>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
