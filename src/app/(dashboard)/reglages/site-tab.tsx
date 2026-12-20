/**
 * Réglages > « Site et prestations » : prestations proposées, présentation de la zone sur le
 * site (nom, secteurs, communes), page Tarifs, check-list des interventions.
 */
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/page";
import { COMMUNES } from "@/content/communes";
import { SERVICES, SERVICE_KEYS } from "@/lib/domain";
import type { SettingValue } from "@/lib/settings";
import { saveChecklistAction, saveOfferedServicesAction, saveSiteAction, saveSitePricesAction, saveSitePromisesAction } from "./actions";

const EXTRA_SECTOR_ROWS = 2;

export function SiteTab({
  offered,
  site,
  checklist,
}: {
  offered: readonly string[];
  site: SettingValue<"site">;
  checklist: readonly string[];
}) {
  const rows = [...site.secteurs, ...Array.from({ length: EXTRA_SECTOR_ROWS }, () => ({ nom: "", ville: "", communes: [] as string[] }))].slice(0, 8);
  return (
    <div className="flex flex-col gap-4">
      <Card title="Prestations proposées" description="Seules les prestations cochées apparaissent sur le site et dans les formulaires ; l'agent 1 refuse poliment les autres.">
        <ActionForm action={saveOfferedServicesAction} submitLabel="Enregistrer les prestations">
          <ul className="grid gap-2 sm:grid-cols-2">
            {SERVICE_KEYS.map((key) => (
              <li key={key}>
                <label className="flex items-center gap-3 text-sm">
                  <input type="checkbox" name="prestation" value={key} defaultChecked={offered.includes(key)} className="size-4" />
                  {SERVICES[key].label}
                </label>
              </li>
            ))}
          </ul>
        </ActionForm>
      </Card>

      <Card
        title="Zone présentée sur le site"
        description="Nom de la zone et secteurs affichés sur l'accueil et la page « Zone ». La zone desservie elle-même (dépôt, rayon) se règle dans l'onglet Zone."
      >
        <ActionForm action={saveSiteAction} submitLabel="Enregistrer la présentation">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">Nom de la zone</span>
            <input name="nomZone" className="control" maxLength={80} defaultValue={site.nomZone} placeholder="Ex. : Sud Seine-et-Marne" />
          </label>
          <div className="mt-4 flex flex-col gap-3">
            {rows.map((s, i) => (
              <fieldset key={i} className="rounded-card border border-border p-3">
                <legend className="px-1 text-sm font-semibold">Secteur {i + 1}</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-sm">
                    <span>Nom du secteur</span>
                    <input name={`secteur_${i}_nom`} className="control" maxLength={80} defaultValue={s.nom} placeholder="Ex. : Secteur Melun" />
                  </label>
                  <label className="flex flex-col gap-1 text-sm">
                    <span>Ville principale</span>
                    <input name={`secteur_${i}_ville`} className="control" maxLength={80} defaultValue={s.ville} placeholder="Ex. : Melun" />
                  </label>
                </div>
                <label className="mt-3 flex flex-col gap-1 text-sm">
                  <span>Communes (codes INSEE, séparés par des virgules)</span>
                  <input name={`secteur_${i}_communes`} className="control" defaultValue={s.communes.join(", ")} placeholder="Ex. : 77288, 77285" />
                </label>
              </fieldset>
            ))}
          </div>
          <p className="field-hint mt-3">
            Communes qui ont un texte et donc une page sur le site :{" "}
            {COMMUNES.map((c) => `${c.name} (${c.citycode})`).join(", ")}. Une autre commune peut être citée dans un secteur mais n&apos;aura pas de page.
          </p>
        </ActionForm>
      </Card>

      <Card
        title="Page Tarifs du site"
        description="Publie une page /tarifs et la mention « dès … la fenêtre » à partir de la grille tarifaire des vitres (onglet Grille tarifaire). Les prix se modifient dans la grille, jamais ici."
      >
        <ActionForm action={saveSitePricesAction} submitLabel="Enregistrer">
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" name="afficherTarifs" defaultChecked={site.afficherTarifs} className="size-4" />
            Afficher les prix sur le site
          </label>
          <p className="field-hint mt-2">
            Recherches fréquentes : « prix laveur de vitres », « tarif nettoyage vitres ». Sans grille des particuliers, la page n&apos;existe pas.
          </p>
        </ActionForm>
      </Card>

      <Card
        title="Promesses du site"
        description="Ce que le site annonce en haut de page, et les vidéos de l'accueil. Vide, à 0 ou décoché : la mention n'apparaît pas. N'annonce que ce que tu tiens vraiment."
      >
        <ActionForm action={saveSitePromisesAction} submitLabel="Enregistrer">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="site-whatsapp" className="field-label">
                Numéro WhatsApp affiché
              </label>
              <input id="site-whatsapp" name="whatsapp" className="control" maxLength={30} inputMode="tel" defaultValue={site.whatsapp} placeholder="Ex. : 07 12 34 56 78" />
              <p className="field-hint">Bouton « Envoyer mes photos sur WhatsApp ». Les visiteurs écrivent à ce numéro.</p>
            </div>
            <div>
              <label htmlFor="site-devis-heures" className="field-label">
                Devis envoyé sous (heures)
              </label>
              <input
                id="site-devis-heures"
                name="devisSousHeures"
                className="control"
                inputMode="numeric"
                maxLength={3}
                defaultValue={site.devisSousHeures > 0 ? String(site.devisSousHeures) : ""}
                placeholder="Ex. : 24"
              />
              <p className="field-hint">Affiche « Devis gratuit sous 24 h ».</p>
            </div>
            <div>
              <label htmlFor="site-debut-interventions" className="field-label">
                Premières interventions à partir du
              </label>
              <input id="site-debut-interventions" name="debutInterventions" type="date" className="control" defaultValue={site.debutInterventions ?? ""} />
              <p className="field-hint">Le mode appel ne propose aucun créneau avant cette date. Elle n&apos;est pas affichée sur le site. Vide : aucune limite.</p>
            </div>
          </div>
          <label className="mt-4 flex items-center gap-3 text-sm">
            <input type="checkbox" name="interventionWeekend" defaultChecked={site.interventionWeekend} className="size-4" />
            Interventions le samedi et le dimanche (réponse « week-end » de la FAQ)
          </label>
          <label className="mt-3 flex items-center gap-3 text-sm">
            <input type="checkbox" name="afficherVideos" defaultChecked={site.afficherVideos} className="size-4" />
            Afficher le bloc « En vidéo » de l&apos;accueil
          </label>
        </ActionForm>
      </Card>

      <Card title="Check-list des interventions" description="Un point par ligne. Proposée à chaque nouvelle intervention ; les interventions déjà planifiées gardent la leur.">
        <ActionForm action={saveChecklistAction} submitLabel="Enregistrer la check-list">
          <label htmlFor="checklist" className="sr-only">
            Check-list
          </label>
          <textarea id="checklist" name="checklist" className="control" rows={7} defaultValue={checklist.join("\n")} />
        </ActionForm>
      </Card>
    </div>
  );
}
