import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/page";
import type { SettingValue } from "@/lib/settings";
import { saveVeilleAction } from "./actions";

const lines = (entries: ReadonlyArray<{ code: string; libelle: string }>) => entries.map((e) => `${e.code} ${e.libelle}`).join("\n");

/** Réglages > « Veille B2B » : filtres de l'agent 5 après lecture de l'annuaire des entreprises. */
export function VeilleTab({ veille }: { veille: SettingValue<"veille"> }) {
  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Activités des sociétés"
        description="L'agent 5 lit l'activité de chaque société (code NAF) dans l'annuaire des entreprises. Une activité recherchée monte dans la note ; une activité exclue n'est jamais proposée. Un code peut être le début d'un code : « 47 » couvre tout le commerce de détail, « 47.73Z » seulement les pharmacies."
      >
        <ActionForm action={saveVeilleAction} submitLabel="Enregistrer">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span>Activités recherchées (une par ligne : code puis libellé)</span>
              <textarea name="nafCibles" className="control font-mono" rows={14} defaultValue={lines(veille.nafCibles)} placeholder="47 Commerce de détail" />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Activités exclues (l&apos;emportent sur les recherchées)</span>
              <textarea name="nafExclus" className="control font-mono" rows={14} defaultValue={lines(veille.nafExclus)} placeholder="81.2 Entreprises de nettoyage" />
            </label>
          </div>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input type="checkbox" name="ecarterSansSalarie" defaultChecked={veille.ecarterSansSalarie} className="mt-1" />
            <span>Écarter les sociétés sans salarié (une boutique tenue seule a pourtant une vitrine : laissez décoché en cas de doute).</span>
          </label>
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input type="checkbox" name="rechercheEmailAuto" defaultChecked={veille.rechercheEmailAuto} className="mt-1" />
            <span>
              Chercher chaque matin (du lundi au vendredi) l&apos;email des prospects les mieux notés sur le site de l&apos;entreprise, et préparer le brouillon à votre nom. Seule l&apos;adresse publiée par l&apos;entreprise elle-même est retenue, après vérification de son numéro SIREN ou de son nom et de son code postal. Chaque email attend votre accord dans « À valider ».
            </span>
          </label>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm">
                <span>Commerces du secteur cherchés par jour (au plus)</span>
                <input type="number" name="commercesParJour" className="control" min={0} max={16} step={1} defaultValue={veille.commercesParJour} />
                <span className="field-hint">
                  En plus des syndics et des sociétés nouvelles, l&apos;agent prend des commerces déjà installés autour de votre dépôt (annuaire officiel des entreprises) et cherche leur email. Chaque recherche coûte environ deux centimes. 0 : pas de commerces.
                </span>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span>Rayon de recherche autour du dépôt (km)</span>
                <input type="number" name="commercesRayonKm" className="control" min={1} max={50} step={1} defaultValue={veille.commercesRayonKm} />
                <span className="field-hint">Le dépôt est celui de Réglages &gt; Zone. Les communes exclues de la zone ne sont jamais prospectées.</span>
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm">
              <span>Activités des commerces, par ordre de priorité (code NAF complet puis libellé)</span>
              <textarea name="commercesNaf" className="control font-mono" rows={12} defaultValue={lines(veille.commercesNaf)} placeholder="68.31Z Agences immobilières" />
              <span className="field-hint">L&apos;agent lit les premières d&apos;abord, trois commerces au plus par activité et par jour. En tête, celles qui ont presque toujours un site avec une adresse email.</span>
            </label>
          </div>
          <label className="mt-4 flex flex-col gap-1 text-sm md:max-w-md">
            <span>Recevoir une copie de chaque email de prospection envoyé</span>
            <input type="email" name="copieProspection" className="control" defaultValue={veille.copieProspection} placeholder="votre adresse email" autoComplete="email" />
            <span className="field-hint">
              Copie cachée, identique à l&apos;email reçu (premier email et relances). Ne cliquez pas sur le lien de désinscription d&apos;une copie : il désinscrirait le destinataire. Vide : pas de copie.
            </span>
          </label>
          <label className="mt-4 flex flex-col gap-1 text-sm sm:max-w-xs">
            <span>Emails de prospection par jour (au plus)</span>
            <input type="number" name="emailsProspectionParJour" className="control" min={0} max={100} step={1} defaultValue={veille.emailsProspectionParJour} />
            <span className="field-hint">Chaque email est relu et validé par vous. Une limite basse protège la boîte d&apos;envoi des filtres anti-spam ; 0 coupe la prospection par email.</span>
          </label>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 md:max-w-2xl">
            <label className="flex flex-col gap-1 text-sm">
              <span>Relance sans réponse, après (jours)</span>
              <input type="number" name="relanceProspectionJours" className="control" min={0} max={30} step={1} defaultValue={veille.relanceProspectionJours} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>Dernier email, après la relance (jours)</span>
              <input type="number" name="derniereProspectionJours" className="control" min={0} max={30} step={1} defaultValue={veille.derniereProspectionJours} />
            </label>
          </div>
          <p className="field-hint mt-1">
            Les relances partent dans la même conversation que le premier email, du lundi au vendredi, et comptent dans la limite du jour. Chacune attend votre accord dans « À valider ». Elles s&apos;arrêtent dès que vous changez le statut du prospect dans le pipeline. 0 : pas de relance.
          </p>
          <p className="field-hint mt-3">
            Toujours écartées, quels que soient ces réglages : les sociétés qui se sont opposées à la prospection commerciale (registre national des entreprises), les sociétés cessées et les entrepreneurs individuels. Liste des codes :{" "}
            <a href="https://www.insee.fr/fr/information/2406147" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
              nomenclature NAF de l&apos;INSEE
            </a>
            .
          </p>
        </ActionForm>
      </Card>
    </div>
  );
}
