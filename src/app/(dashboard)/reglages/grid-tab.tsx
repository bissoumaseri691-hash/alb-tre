/**
 * Réglages > Grille tarifaire (phase 2) : réglages des devis, frais de déplacement, une grille
 * par prestation de vitres proposée, et simulateur (vrai moteur de prix, dans le navigateur).
 * Aucun prix n'est prérempli : tant qu'une grille est vide, les demandes passent « sur visite ».
 */
import { PriceSimulator } from "@/components/admin/price-simulator";
import { RowsEditor } from "@/components/admin/rows-editor";
import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/feedback";
import { Card } from "@/components/ui/page";
import { windowGridFields } from "@/lib/dashboard/pricing-settings";
import {
  SERVICES,
  SOILING_LEVELS,
  SOILING_LEVEL_LABELS,
  WINDOW_EXTRA_LABELS,
  WINDOW_VERANDA_M2,
  WINDOW_FREQUENCIES,
  WINDOW_FREQUENCY_LABELS,
  WINDOW_HEIGHTS,
  WINDOW_HEIGHT_LABELS,
  WINDOW_ITEM_HINTS,
  WINDOW_ITEM_LABELS,
  WINDOW_PLACES,
  WINDOW_PLACE_LABELS,
  WINDOW_SIDES,
  WINDOW_SIDES_LABELS,
  offeredWindowPlaces,
  type ServiceKey,
} from "@/lib/domain";
import type { PricingConfig, StoredWindowGrid, TravelFees } from "@/lib/pricing";
import type { SettingValue } from "@/lib/settings";
import { saveContractAction, saveDevisAction, saveNumberingAction, saveTravelFeesAction, saveWelcomeOfferAction, saveWindowGridAction } from "./actions";

/** Centimes → « 12,50 » / « 12 » (valeur d'un champ). */
function eurosValue(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  const euros = Math.trunc(cents / 100);
  const rest = cents % 100;
  return rest === 0 ? String(euros) : `${euros},${String(rest).padStart(2, "0")}`;
}

/** Points de base → « 60 » / « 12,5 ». */
function percentValue(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "";
  return String(bp / 100).replace(".", ",");
}

function Input({
  name,
  label,
  value,
  hint,
  suffix,
  idSuffix,
  inputMode = "decimal",
}: {
  name: string;
  label: string;
  value: string;
  hint?: string;
  suffix?: string;
  idSuffix: string;
  inputMode?: "decimal" | "numeric" | "text";
}) {
  const id = `grille-${idSuffix}-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input id={id} name={name} inputMode={inputMode} defaultValue={value} className="control" aria-describedby={hint ? `${id}-aide` : undefined} />
        {suffix ? <span className="shrink-0 text-sm text-muted-foreground">{suffix}</span> : null}
      </div>
      {hint ? (
        <p id={`${id}-aide`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function currentYear(): number {
  return new Date().getFullYear();
}

function nextNumberLabel(n: SettingValue<"numerotation">): string {
  const year = currentYear();
  const next = n.annee === year ? n.dernier + 1 : 1;
  return `${n.prefixe}${year}-${String(next).padStart(4, "0")}`;
}

/** « Sans engagement, préavis 30 jours. » */
function contractSummary(c: SettingValue<"contrat">): string {
  const engagement = c.dureeMois === 0 ? "Sans engagement" : `Engagement de ${c.dureeMois} mois, reconduit tacitement`;
  const notice = c.preavisJours > 0 ? `préavis de ${c.preavisJours} jours` : "sans préavis";
  return `Pour les formules à passages réguliers, téléchargeable avec le devis validé. ${engagement}, ${notice}.`;
}

/** « Active : -20 %, demandes du 8 au 31 décembre 2026, maison. » */
function welcomeSummary(w: SettingValue<"offreBienvenue">): string {
  if (!w.active) return "Désactivée : aucune remise de bienvenue sur les devis.";
  const fmt = (d: string) => new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const dates = w.du && w.au ? `demandes du ${fmt(w.du)} au ${fmt(w.au)}` : w.au ? `demandes jusqu'au ${fmt(w.au)}` : w.du ? `demandes à partir du ${fmt(w.du)}` : "sans date de fin";
  const places = w.lieux.map((p) => WINDOW_PLACE_LABELS[p].toLowerCase()).join(", ");
  return `Active : -${percentValue(w.remiseBp)} % sur la 1re intervention, ${dates}, ${places}.`;
}

export function GridTab({
  offered,
  grids,
  devis,
  welcome,
  contract,
  numbering,
  travelFees,
  config,
}: {
  offered: readonly string[];
  grids: Partial<Record<ServiceKey, StoredWindowGrid | null>>;
  devis: SettingValue<"devis">;
  welcome: SettingValue<"offreBienvenue">;
  contract: SettingValue<"contrat">;
  numbering: SettingValue<"numerotation">;
  travelFees: TravelFees;
  config: PricingConfig;
}) {
  const places = offeredWindowPlaces(offered);
  const services = [...new Set(places.map((p) => (p === "commerce" ? "vitres_professionnels" : p === "copropriete" ? "vitres_copropriete" : "vitres")))] as ServiceKey[];
  const missing = services.filter((s) => !grids[s]);

  return (
    <div className="flex flex-col gap-4">
      {missing.length > 0 ? (
        <Alert tone="warning" title="Grille à remplir">
          Sans grille, une demande de {missing.map((s) => SERVICES[s].label.toLowerCase()).join(" ou ")} est classée « visite nécessaire » : aucun prix
          n&apos;est jamais inventé.
        </Alert>
      ) : null}

      <Card title="Devis" description="TVA, plancher horaire, équipe, crédit d'impôt. Les prix sont dans les grilles plus bas.">
        <ActionForm action={saveDevisAction} submitLabel="Enregistrer">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="grille-devis-tvaMode" className="label">
                Régime de TVA
              </label>
              <select id="grille-devis-tvaMode" name="tvaMode" defaultValue={devis.tvaMode} className="control h-11">
                <option value="franchise">Franchise (micro-entreprise) : TVA non applicable, art. 293 B du CGI</option>
                <option value="assujetti">TVA facturée</option>
              </select>
            </div>
            <Input name="plancherHoraire" label="Plancher horaire HT" value={eurosValue(devis.plancherHoraireCents)} suffix="€ / heure" idSuffix="devis" hint="En dessous (prix ÷ temps de travail), le devis est signalé « sous le coût »." />
            <Input name="tauxTvaParticulier" label="TVA particuliers" value={percentValue(devis.tauxTvaParticulierBp)} suffix="%" idSuffix="devis" hint="Utilisée seulement si la TVA est facturée." />
            <Input name="tauxTvaPro" label="TVA professionnels" value={percentValue(devis.tauxTvaProBp)} suffix="%" idSuffix="devis" />
            <Input name="validiteJours" label="Validité d'un devis" value={String(devis.validiteJours)} suffix="jours" idSuffix="devis" inputMode="numeric" />
            <Input name="seuilDeuxAgentsMinutes" label="Deux personnes au-delà de" value={String(devis.seuilDeuxAgentsMinutes)} suffix="minutes de travail" idSuffix="devis" inputMode="numeric" />
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="sapActif" defaultChecked={devis.sapActif} className="mt-1 size-4" />
              <span>
                <span className="font-medium">Crédit d&apos;impôt « services à la personne »</span>
                <span className="field-hint block">Annonce le crédit d&apos;impôt de 50 % aux particuliers (site, devis, mode appel). Seulement avec un numéro de déclaration.</span>
              </span>
            </label>
            <Input name="sapNumeroDeclaration" label="Numéro de déclaration SAP" value={devis.sapNumeroDeclaration} idSuffix="devis" inputMode="text" hint="Le tien, ou celui de ta coopérative." />
            <Input
              name="sapCooperative"
              label="Coopérative de services à la personne"
              value={devis.sapCooperative}
              idSuffix="devis"
              inputMode="text"
              hint="Son nom si tu passes par une coopérative : c'est elle qui facture les particuliers, avec sa TVA. Vide : tu as ta propre déclaration."
            />
            <Input
              name="sapCooperativeLien"
              label="Lien de la coopérative"
              value={devis.sapCooperativeLien}
              idSuffix="devis"
              inputMode="text"
              hint="Sa page sur l'avance immédiate : le nom de la coopérative, en haut de l'accueil, mène à cette page."
            />
            <Input
              name="sapCooperativeTva"
              label="TVA de la coopérative"
              value={percentValue(devis.sapCooperativeTvaBp)}
              suffix="%"
              idSuffix="devis"
              hint="10 % pour l'entretien de la maison. Ajoutée aux prix des particuliers, même si tu es en franchise."
            />
            <label className="flex items-start gap-3 text-sm sm:col-span-2">
              <input type="checkbox" name="sapAvanceImmediate" defaultChecked={devis.sapAvanceImmediate} className="mt-1 size-4" />
              <span>
                <span className="font-medium">Avance immédiate de l&apos;Urssaf</span>
                <span className="field-hint block">Le site dit que le client peut ne régler que la moitié. À cocher seulement si ta coopérative la propose.</span>
              </span>
            </label>
          </div>
          <div className="mt-4">
            <label htmlFor="grille-devis-conditionsPaiement" className="label">
              Conditions de paiement (imprimées sur le devis)
            </label>
            <textarea
              id="grille-devis-conditionsPaiement"
              name="conditionsPaiement"
              className="control"
              rows={2}
              maxLength={1000}
              defaultValue={devis.conditionsPaiement}
              placeholder="Ex. : paiement à la fin de l'intervention, par virement, chèque ou espèces. Pas d'acompte."
            />
            <p className="field-hint">À faire valider par votre comptable. Vide : le devis affiche « [à compléter] ». L&apos;assurance RC pro se règle dans l&apos;onglet Société.</p>
          </div>
        </ActionForm>
      </Card>

      <Card title="Offre de bienvenue" description={welcomeSummary(welcome)}>
        <ActionForm action={saveWelcomeOfferAction} submitLabel="Enregistrer">
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="active" defaultChecked={welcome.active} className="mt-1 size-4" />
            <span>
              <span className="font-medium">Appliquer l&apos;offre aux pré-devis</span>
              <span className="field-hint block">
                Pour la 1re intervention d&apos;un nouveau client (personne qui n&apos;a encore rien signé), demande arrivée entre les dates ci-dessous. Non
                cumulable avec la remise de passage régulier : la plus forte s&apos;applique, et le devis indique le prix des passages suivants.
              </span>
            </span>
          </label>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Input name="remise" label="Remise" value={percentValue(welcome.remiseBp)} suffix="%" idSuffix="bienvenue" hint="Celle annoncée dans vos publicités (ex. 20)." />
            <Input name="libelle" label="Libellé sur le devis" value={welcome.libelle} idSuffix="bienvenue" inputMode="text" hint="Suivi du taux, ex. « (-20 %) »." />
            <div>
              <label htmlFor="grille-bienvenue-du" className="label">
                Demandes reçues à partir du
              </label>
              <input id="grille-bienvenue-du" name="du" type="date" defaultValue={welcome.du ?? ""} className="control" />
              <p className="field-hint">Vide : dès maintenant.</p>
            </div>
            <div>
              <label htmlFor="grille-bienvenue-au" className="label">
                Jusqu&apos;au (inclus)
              </label>
              <input id="grille-bienvenue-au" name="au" type="date" defaultValue={welcome.au ?? ""} className="control" />
              <p className="field-hint">Vide : sans date de fin.</p>
            </div>
          </div>
          <fieldset className="mt-4">
            <legend className="label">Lieux concernés</legend>
            <div className="flex flex-wrap gap-4">
              {WINDOW_PLACES.map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="lieux" value={p} defaultChecked={welcome.lieux.includes(p)} className="size-4" />
                  {WINDOW_PLACE_LABELS[p]}
                </label>
              ))}
            </div>
            <p className="field-hint">« Forfait Maison ou Véranda » : cochez Maison (la véranda est une option de la maison).</p>
          </fieldset>
        </ActionForm>
      </Card>

      <Card title="Contrat d'entretien" description={contractSummary(contract)}>
        {!contract.mediateur.trim() ? (
          <Alert tone="warning" className="mb-4" title="Médiateur de la consommation à choisir">
            Obligatoire avant de signer un contrat avec un particulier. Tant qu&apos;il manque, le contrat affiche « [à compléter] » en rouge.
          </Alert>
        ) : null}
        <ActionForm action={saveContractAction} submitLabel="Enregistrer">
          <div className="grid gap-4 sm:grid-cols-3">
            <Input name="dureeMois" label="Durée d'engagement" value={String(contract.dureeMois)} suffix="mois" idSuffix="contrat" inputMode="numeric" hint="0 : sans engagement, résiliable à tout moment." />
            <Input name="preavisJours" label="Préavis de résiliation" value={String(contract.preavisJours)} suffix="jours" idSuffix="contrat" inputMode="numeric" />
            <Input name="delaiReportHeures" label="Report d'un passage sans frais" value={String(contract.delaiReportHeures)} suffix="heures avant" idSuffix="contrat" inputMode="numeric" />
          </div>
          <div className="mt-4 grid gap-4">
            <div>
              <label htmlFor="grille-contrat-garantie" className="label">
                Garantie
              </label>
              <textarea id="grille-contrat-garantie" name="garantie" className="control" rows={2} maxLength={600} defaultValue={contract.garantie} />
              <p className="field-hint">Vide : pas d&apos;article « Garantie ».</p>
            </div>
            <div>
              <label htmlFor="grille-contrat-mediateur" className="label">
                Médiateur de la consommation
              </label>
              <textarea
                id="grille-contrat-mediateur"
                name="mediateur"
                className="control"
                rows={2}
                maxLength={400}
                defaultValue={contract.mediateur}
                placeholder="Nom du médiateur, adresse postale et site internet"
              />
              <p className="field-hint">Celui auquel vous avez adhéré. Obligatoire pour les particuliers.</p>
            </div>
            <div>
              <label htmlFor="grille-contrat-clausesSupplementaires" className="label">
                Clauses particulières
              </label>
              <textarea id="grille-contrat-clausesSupplementaires" name="clausesSupplementaires" className="control" rows={3} maxLength={3000} defaultValue={contract.clausesSupplementaires} />
              <p className="field-hint">Ajoutées en dernier article. Vide : pas d&apos;article. Les changements valent pour les prochains devis validés ; un contrat déjà établi ne change pas.</p>
            </div>
          </div>
        </ActionForm>
      </Card>

      <Card
        title="Numérotation des devis"
        description={`Chaque devis validé reçoit le numéro suivant, sans trou ni doublon. Prochain numéro : ${nextNumberLabel(numbering)}.`}
      >
        <ActionForm action={saveNumberingAction} submitLabel="Enregistrer">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input name="prefixe" label="Préfixe" value={numbering.prefixe} idSuffix="numerotation" inputMode="text" hint="1 à 4 lettres (ex. D pour « D2026-0001 »)." />
            <Input
              name="dernier"
              label="Dernier numéro déjà utilisé cette année"
              value={String(numbering.annee === currentYear() ? numbering.dernier : 0)}
              idSuffix="numerotation"
              inputMode="numeric"
              hint="Pour continuer votre numérotation actuelle. Impossible de revenir en arrière."
            />
          </div>
        </ActionForm>
      </Card>

      <Card title="Frais de déplacement" description="Selon la distance entre le centre de la zone (ou le dépôt) et le lieu d'intervention.">
        <ActionForm action={saveTravelFeesAction} submitLabel="Enregistrer">
          <RowsEditor
            legend="Jusqu'à … km : montant HT"
            hint="Ex. 10 km : 0 ; 18 km : 8. Au-delà de la dernière tranche, la dernière s'applique. Aucune ligne : pas de frais."
            columns={[
              { name: "trancheKm", label: "Jusqu'à (km)", kind: "decimal", placeholder: "ex. 10" },
              { name: "trancheMontant", label: "Montant (€ HT)", kind: "decimal", placeholder: "ex. 0" },
            ]}
            initialRows={travelFees.tranches.map((t) => [String(t.jusquaKm).replace(".", ","), eurosValue(t.montantCents)])}
            addLabel="Ajouter une tranche"
            gridClassName="sm:grid-cols-2"
          />
        </ActionForm>
      </Card>

      {services.map((service) => (
        <GridCard key={service} service={service} stored={grids[service] ?? null} />
      ))}

      {places.length > 0 ? (
        <Card title="Essayer un calcul" description="Le vrai moteur de prix, avec les grilles enregistrées. Rien n'est envoyé ni enregistré.">
          <PriceSimulator places={places} grids={grids} config={config} welcome={welcome} />
        </Card>
      ) : null}
    </div>
  );
}

function GridCard({ service, stored }: { service: ServiceKey; stored: StoredWindowGrid | null }) {
  const fields = windowGridFields(service);
  const g = stored?.grid ?? null;
  return (
    <Card
      title={`Grille : ${SERVICES[service].label}`}
      description="Prix d'une vitre lavée des deux côtés, en euros HT, et temps de travail. Prix vide : ce type de vitre passe « sur visite »."
    >
      <ActionForm action={saveWindowGridAction} submitLabel="Enregistrer la grille">
        <input type="hidden" name="service" value={service} />
        <div className="space-y-3">
          {fields.items.map((item) => (
            <div key={item} className="grid items-end gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
              <p className="text-sm">
                <span className="font-medium">{WINDOW_ITEM_LABELS[item]}</span>
                <span className="block text-xs text-muted-foreground">{WINDOW_ITEM_HINTS[item]}</span>
              </p>
              <Input name={`prix_${item}`} label="Prix" value={eurosValue(g?.articles[item]?.prixCents)} suffix="€" idSuffix={service} />
              <Input name={`minutes_${item}`} label="Temps" value={g?.articles[item] ? String(g.articles[item]?.minutes).replace(".", ",") : ""} suffix="min" idSuffix={service} />
            </div>
          ))}
        </div>

        <h3 className="mt-6 text-sm font-semibold">Côtés lavés (part du prix d&apos;une vitre)</h3>
        <div className="mt-2 grid gap-4 sm:grid-cols-3">
          {WINDOW_SIDES.map((s) => (
            <Input key={s} name={`cotes_${s}`} label={WINDOW_SIDES_LABELS[s]} value={percentValue(g?.cotesBp[s] ?? (s === "les_deux" ? 10000 : null))} suffix="%" idSuffix={service} />
          ))}
        </div>

        <h3 className="mt-6 text-sm font-semibold">État des vitres (coefficient sur les vitres, 100 % = prix normal)</h3>
        <div className="mt-2 grid gap-4 sm:grid-cols-3">
          {SOILING_LEVELS.map((l) => (
            <Input key={l} name={`salissure_${l}`} label={SOILING_LEVEL_LABELS[l]} value={percentValue(g?.salissureBp[l] ?? (l === "standard" ? 10000 : null))} suffix="%" idSuffix={service} />
          ))}
        </div>
        <p className="field-hint">« Léger » = nettoyées il y a moins de 6 mois ; « très sale » = plus d&apos;un an ou jamais. Vide = 100 %.</p>

        {fields.extras.length > 0 ? (
          <>
            <h3 className="mt-6 text-sm font-semibold">Options</h3>
            <div className="mt-2 grid gap-4 sm:grid-cols-3">
              {fields.extras.includes("petitsCarreaux") ? (
                <Input name="petitsCarreaux" label={WINDOW_EXTRA_LABELS.petitsCarreaux} value={percentValue(g?.petitsCarreauxBp)} suffix="% en plus" idSuffix={service} />
              ) : null}
              {fields.extras.includes("encadrements") ? (
                <Input name="encadrements" label={WINDOW_EXTRA_LABELS.encadrements} value={percentValue(g?.encadrementsBp)} suffix="% en plus" idSuffix={service} />
              ) : null}
              {fields.extras.includes("finDeChantier") ? (
                <Input
                  name="finDeChantier"
                  label="Fin de chantier (peinture, colle, ciment)"
                  value={percentValue(g?.finDeChantierBp)}
                  suffix="% en plus"
                  idSuffix={service}
                  hint="Remplace le coefficient « très sale ». Vide : aucune majoration."
                />
              ) : null}
            </div>
            {fields.extras.includes("veranda") ? (
              <>
                <h3 className="mt-6 text-sm font-semibold">Véranda (forfaits HT)</h3>
                <div className="mt-2 grid gap-4 lg:grid-cols-3">
                  {(
                    [
                      ["veranda", `Sans le toit, jusqu'à ${WINDOW_VERANDA_M2.parois} m²`, g?.veranda],
                      ["verandaToit", `Avec le toit, jusqu'à ${WINDOW_VERANDA_M2.toit} m²`, g?.verandaToit],
                      ["verandaToitGrande", `Avec le toit, de ${WINDOW_VERANDA_M2.toit} à ${WINDOW_VERANDA_M2.toit_grande} m²`, g?.verandaToitGrande],
                    ] as const
                  ).map(([name, label, price]) => (
                    <div key={name} className="grid grid-cols-2 gap-3">
                      <Input name={`${name}_prix`} label={label} value={eurosValue(price?.prixCents)} suffix="€" idSuffix={service} hint="Vide : sur photos ou visite." />
                      <Input name={`${name}_minutes`} label="Temps" value={price ? String(price.minutes) : ""} suffix="min" idSuffix={service} />
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : null}

        {fields.height ? (
          <>
            <h3 className="mt-6 text-sm font-semibold">Hauteur (majoration sur les prestations)</h3>
            <div className="mt-2 grid gap-4 sm:grid-cols-3">
              {WINDOW_HEIGHTS.map((h) => (
                <Input
                  key={h}
                  name={`hauteur_${h}`}
                  label={WINDOW_HEIGHT_LABELS[h]}
                  value={percentValue(g ? g.hauteurBp[h] : h === "plain_pied" ? 0 : null)}
                  suffix="% en plus"
                  idSuffix={service}
                  hint={h === "plain_pied" ? undefined : "Vide : sur visite."}
                />
              ))}
            </div>
          </>
        ) : null}

        {fields.floors ? (
          <>
            <h3 className="mt-6 text-sm font-semibold">Appartement sans ascenseur</h3>
            <div className="mt-2 grid gap-4 sm:grid-cols-3">
              <Input name="etage_aPartirDe" label="À partir de l'étage" value={g ? String(g.etageSansAscenseur.aPartirDe) : ""} idSuffix={service} inputMode="numeric" />
              <Input name="etage_prix" label="Supplément par étage" value={eurosValue(g?.etageSansAscenseur.parEtageCents)} suffix="€" idSuffix={service} hint="Vide : aucun supplément." />
            </div>
          </>
        ) : null}

        <h3 className="mt-6 text-sm font-semibold">Passages réguliers (remise sur le prix d&apos;un passage)</h3>
        <div className="mt-2 grid gap-4 sm:grid-cols-4">
          {WINDOW_FREQUENCIES.map((f) => (
            <Input key={f} name={`frequence_${f}`} label={WINDOW_FREQUENCY_LABELS[f]} value={percentValue(g?.frequenceRemiseBp[f])} suffix="% de remise" idSuffix={service} />
          ))}
        </div>
        <label className="mt-3 flex items-start gap-3 text-sm">
          <input type="checkbox" name="remiseDesLe2ePassage" defaultChecked={g?.remiseDesLe2ePassage === true} className="mt-1 size-4" />
          <span>
            <span className="font-medium">Remise à partir du 2e passage</span>
            <span className="block text-muted-foreground">
              Le 1er passage d&apos;une formule est au tarif sans remise ; le devis et le contrat donnent le prix des passages suivants.
            </span>
          </span>
        </label>

        <h3 className="mt-6 text-sm font-semibold">Minimum et visite</h3>
        <div className="mt-2 grid gap-4 sm:grid-cols-3">
          <Input name="minimum" label="Minimum de facturation" value={eurosValue(stored?.minimumCents)} suffix="€ HT" idSuffix={service} hint="Un petit chantier est complété jusqu'à ce montant." />
          <Input
            name="minimumPonctuel"
            label="Minimum d'un passage unique"
            value={eurosValue(g?.minimumPonctuelCents)}
            suffix="€ HT"
            idSuffix={service}
            hint="Vide : le même minimum que les passages réguliers."
          />
          <Input
            name="visiteAuDela"
            label="Visite au-delà de"
            value={g?.visiteAuDelaDeVitres ? String(g.visiteAuDelaDeVitres) : ""}
            suffix="vitres"
            idSuffix={service}
            inputMode="numeric"
            hint="Gros chantiers : aucun prix automatique, une visite est proposée. Vide : jamais."
          />
        </div>
      </ActionForm>
    </Card>
  );
}
