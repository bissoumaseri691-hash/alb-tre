import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/db";
import { RowsEditor } from "@/components/admin/rows-editor";
import { TemplateEditor } from "@/components/admin/template-editor";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/feedback";
import { IconExternalLink, IconMail, IconSliders, IconUser } from "@/components/ui/icons";
import { Card, EmptyState, PageHeader } from "@/components/ui/page";
import { can } from "@/lib/auth";
import { requirePermission } from "@/lib/dashboard/context";
import { formatDateTime, messageChannelLabel } from "@/lib/dashboard/format";
import {
  PLACEHOLDER_COMPANY_NAME,
  countTelegramRecipients,
  loadCompany,
  loadSettingsValue,
  loadTemplates,
  loadZone,
  type TemplateView,
  type ZoneView,
} from "@/lib/dashboard/settings";
import {
  META_TARGET_LABELS,
  SETTINGS_TABS,
  TIME_ZONE_OPTIONS,
  mapLink,
  parseSettingsTab,
  settingsTabHref,
  templatePreviewValues,
  type SettingsTab,
} from "@/lib/dashboard/settings-model";
import { loadUsers, type UserView } from "@/lib/dashboard/users";
import { whatsappRecipient } from "@/lib/notify/callback";
import { lastRecapStatus, type LastRecapStatus } from "@/lib/recap";
import { env } from "@/lib/env";
import { META_TARGET_FIELDS, resolveMetaTarget } from "@/lib/meta/mapping";
import { withCompanyName, type SettingValue } from "@/lib/settings";
import {
  decideTemplateAction,
  saveAiAction,
  saveCollecteAction,
  saveCompanyAction,
  saveHorairesAction,
  saveNotificationsAction,
  saveTemplateAction,
  saveRemunerationAction,
  saveUserAction,
  saveZoneAction,
} from "./actions";

import { WINDOW_SERVICES } from "@/lib/domain";
import { centsToInputText, loadPricingConfig, loadTravelFees, loadWindowGrid } from "@/lib/pricing";
import { GridTab } from "./grid-tab";
import { SiteTab } from "./site-tab";
import { AdsTab } from "./ads-tab";
import { VeilleTab } from "./veille-tab";
import { isMetaAdsConfigured } from "@/lib/meta/ads";
import { isMetaCapiConfigured } from "@/lib/meta/capi";

export const metadata: Metadata = { title: "Réglages" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Onglets à venir. */
const COMING: Partial<Record<SettingsTab, string>> = {};

export default async function ReglagesPage({ searchParams }: Props) {
  const user = await requirePermission("settings:edit");
  const tab = parseSettingsTab((await searchParams).onglet);
  const db = getDb();

  let content: ReactNode;
  if (tab === "societe") {
    content = <CompanyTab company={await loadCompany(db)} />;
  } else if (tab === "zone") {
    content = <ZoneTab zone={await loadZone(db)} />;
  } else if (tab === "modeles") {
    const [items, company] = await Promise.all([loadTemplates(db), loadCompany(db)]);
    content = (
      <TemplatesTab
        items={items}
        companyName={company.nom}
        previewValues={templatePreviewValues(company, env().APP_URL)}
        canApprove={can(user, "templates:approve")}
      />
    );
  } else if (tab === "collecte") {
    const [collecte, company] = await Promise.all([loadSettingsValue(db, "collecte"), loadCompany(db)]);
    content = <CollecteTab collecte={collecte} companyName={company.nom} />;
  } else if (tab === "horaires") {
    content = <HorairesTab horaires={await loadSettingsValue(db, "horaires")} />;
  } else if (tab === "notifications") {
    const [notifications, recipients, horaires, lastRecap, team] = await Promise.all([
      loadSettingsValue(db, "notifications"),
      countTelegramRecipients(db),
      loadSettingsValue(db, "horaires"),
      lastRecapStatus(db),
      loadUsers(db),
    ]);
    content = (
      <NotificationsTab
        notifications={notifications}
        recipients={recipients}
        team={team.filter((u) => u.active)}
        recapTime={horaires.recapMatin}
        lastRecap={lastRecap}
        telegramConfigured={Boolean(env().TELEGRAM_BOT_TOKEN)}
        emailConfigured={Boolean(env().RESEND_API_KEY && env().EMAIL_FROM)}
        whatsappConfigured={Boolean(env().WHATSAPP_ACCESS_TOKEN && /^\d{5,30}$/.test(env().WHATSAPP_PHONE_NUMBER_ID ?? ""))}
      />
    );
  } else if (tab === "ia") {
    content = <AiTab ia={await loadSettingsValue(db, "ia")} />;
  } else if (tab === "utilisateurs") {
    content = <UsersTab items={await loadUsers(db)} currentUserId={user.id} remuneration={await loadSettingsValue(db, "remuneration")} />;
  } else if (tab === "grille") {
    const [collecte, devis, welcome, contract, numbering, travelFees, config, ...stored] = await Promise.all([
      loadSettingsValue(db, "collecte"),
      loadSettingsValue(db, "devis"),
      loadSettingsValue(db, "offreBienvenue"),
      loadSettingsValue(db, "contrat"),
      loadSettingsValue(db, "numerotation"),
      loadTravelFees(db),
      loadPricingConfig(db),
      ...WINDOW_SERVICES.map((service) => loadWindowGrid(db, service)),
    ]);
    const grids = Object.fromEntries(
      WINDOW_SERVICES.map((service, i) => [service, stored[i] ? { grid: stored[i].grid, minimumCents: stored[i].minimumCents } : null]),
    );
    content = (
      <GridTab offered={collecte.prestationsProposees} grids={grids} devis={devis} welcome={welcome} contract={contract} numbering={numbering} travelFees={travelFees} config={config} />
    );
  } else if (tab === "site") {
    const [collecte, site, interventions] = await Promise.all([
      loadSettingsValue(db, "collecte"),
      loadSettingsValue(db, "site"),
      loadSettingsValue(db, "interventions"),
    ]);
    content = <SiteTab offered={collecte.prestationsProposees} site={site} checklist={interventions.checklist} />;
  } else if (tab === "publicite") {
    content = <AdsTab pub={await loadSettingsValue(db, "publicite")} tokenConfigured={isMetaAdsConfigured()} capiConfigured={isMetaCapiConfigured()} />;
  } else if (tab === "veille") {
    content = <VeilleTab veille={await loadSettingsValue(db, "veille")} />;
  } else {
    content = <EmptyState icon={<IconSliders />} title="Bientôt disponible" description={COMING[tab]} />;
  }

  return (
    <div className="page-container">
      <PageHeader title="Réglages" description="Les valeurs propres à l'entreprise : modifiables ici, jamais écrites dans le code." />
      <nav className="tabs mb-6" aria-label="Rubriques des réglages">
        {SETTINGS_TABS.map((t) => (
          <Link key={t.key} href={settingsTabHref(t.key)} className="tab" aria-current={tab === t.key ? "page" : undefined}>
            {t.label}
          </Link>
        ))}
      </nav>
      {content}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Champs simples
// ---------------------------------------------------------------------------

function TextField({
  name,
  label,
  value,
  hint,
  type = "text",
  required,
  inputMode,
  autoComplete = "off",
  idSuffix,
}: {
  name: string;
  label: string;
  value: string | number | null;
  hint?: ReactNode;
  type?: string;
  required?: boolean;
  inputMode?: "decimal" | "numeric" | "tel" | "email" | "url";
  autoComplete?: string;
  /** Plusieurs formulaires sur la page (un par compte) : identifiants HTML uniques. */
  idSuffix?: string;
}) {
  const id = idSuffix ? `reglage-${name}-${idSuffix}` : `reglage-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
        {required ? (
          <span className="field-required" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        inputMode={inputMode}
        autoComplete={autoComplete}
        required={required}
        className="control"
        defaultValue={value === null ? "" : String(value)}
        aria-describedby={hint ? `${id}-aide` : undefined}
      />
      {hint ? (
        <p id={`${id}-aide`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Société
// ---------------------------------------------------------------------------

function CompanyTab({ company }: { company: SettingValue<"societe"> }) {
  return (
    <Card title="Société" description="Nom et coordonnées repris dans les messages, le formulaire du site et, en phase 2, les devis.">
      {company.nom === PLACEHOLDER_COMPANY_NAME ? (
        <Alert tone="warning" className="mb-4" title="Nom de la société à définir">
          Les messages et le formulaire affichent encore « {PLACEHOLDER_COMPANY_NAME} ».
        </Alert>
      ) : null}
      <ActionForm action={saveCompanyAction} submitLabel="Enregistrer">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="nom" label="Nom commercial" value={company.nom} required hint="Affiché aux clients : signature des messages, logo des emails, pied de page." />
          <TextField name="raisonSociale" label="Raison sociale" value={company.raisonSociale} />
          <TextField name="siret" label="SIRET" value={company.siret} inputMode="numeric" hint="14 chiffres ; la clé de contrôle est vérifiée." />
          <TextField name="adresse" label="Adresse du siège" value={company.adresse} hint="Imprimée sur les devis et les contrats (mention obligatoire)." />
          <TextField
            name="adressePublique"
            label="Adresse affichée sur le site"
            value={company.adressePublique}
            hint="Vide : l'adresse du siège. Si le siège est votre domicile, indiquez ici une adresse de domiciliation : la loi demande une adresse complète dans les mentions légales."
          />
          <TextField name="telephone" label="Téléphone" value={company.telephone} type="tel" inputMode="tel" hint="Variable {{telephone_societe}} des messages." />
          <TextField name="email" label="Email" value={company.email} type="email" inputMode="email" />
          <TextField name="siteWeb" label="Site web" value={company.siteWeb} inputMode="url" />
          <TextField name="lienAvisGoogle" label="Lien d'avis Google" value={company.lienAvisGoogle} inputMode="url" hint="Utilisé à partir de la phase 3." />
          <div>
            <label htmlFor="reglage-couleurPrincipale" className="label">
              Couleur principale
            </label>
            <input
              id="reglage-couleurPrincipale"
              name="couleurPrincipale"
              type="color"
              className="control h-11 w-24 p-1"
              defaultValue={company.couleurPrincipale}
            />
            <p className="field-hint">Menu et boutons du tableau de bord ; le contraste du texte est ajusté automatiquement.</p>
          </div>
          <TextField name="assuranceRcPro" label="Assurance RC pro" value={company.assuranceRcPro} hint="Assureur et numéro de contrat, pour les devis (phase 2)." />
        </div>
        <h3 className="mt-6 text-sm font-semibold">Mentions légales du site</h3>
        <p className="field-hint mb-3">Obligatoires : affichées sur la page « Mentions légales » avec le nom, l&apos;adresse, le SIRET, le téléphone et l&apos;email ci-dessus.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="formeJuridique" label="Forme juridique et capital" value={company.formeJuridique} hint="Par exemple : SAS au capital de 1 000 €. Entrepreneur individuel : « Entreprise individuelle »." />
          <TextField name="rcs" label="Immatriculation" value={company.rcs} hint="Par exemple : RCS Melun 123 456 789." />
          <TextField name="directeurPublication" label="Directeur de la publication" value={company.directeurPublication} hint="Prénom et nom du responsable du site." />
          <TextField name="hebergeur" label="Hébergeur du site" value={company.hebergeur} hint="Nom, adresse et téléphone de l'hébergeur (Vercel, une fois le site en ligne)." />
        </div>
        <h3 className="mt-6 text-sm font-semibold">Présence en ligne (référencement local)</h3>
        <p className="field-hint mb-3">
          Adresses de tes fiches : le site les déclare à Google comme étant la même entreprise et les affiche en pied de page. Garde exactement le même nom, le même téléphone et la même zone partout.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="lienFicheGoogle" label="Fiche Google (Maps)" value={company.lienFicheGoogle} inputMode="url" hint="Lien « Partager » de ta fiche Google Business Profile." />
          <TextField name="lienPagesJaunes" label="Fiche PagesJaunes" value={company.lienPagesJaunes} inputMode="url" />
          <TextField name="lienFacebook" label="Page Facebook" value={company.lienFacebook} inputMode="url" />
          <TextField name="lienInstagram" label="Compte Instagram" value={company.lienInstagram} inputMode="url" />
        </div>
      </ActionForm>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Zone
// ---------------------------------------------------------------------------

function ZoneTab({ zone }: { zone: ZoneView | null }) {
  if (!zone) {
    return (
      <Alert tone="warning" title="Aucune zone desservie">
        Lancez une fois « pnpm db:seed » pour créer la zone de départ, puis réglez-la ici.
      </Alert>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <Card title="Dépôt actuel">
        <p className="text-sm font-medium">{zone.depotLabel ?? "Adresse non renseignée"}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {`${zone.depotLat.toFixed(5)}, ${zone.depotLng.toFixed(5)} · rayon ${zone.radiusKm.toLocaleString("fr-FR")} km · `}
          <a href={mapLink(zone.depotLat, zone.depotLng)} target="_blank" rel="noopener noreferrer">
            Voir sur une carte
            <IconExternalLink className="ml-1 inline size-3.5" />
          </a>
        </p>
      </Card>
      <Card
        title="Zone desservie"
        description="Une demande est dans la zone si sa distance au dépôt (à vol d'oiseau) est dans le rayon, sauf commune exclue ; une commune incluse l'est toujours."
      >
        <ActionForm action={saveZoneAction} submitLabel="Enregistrer la zone">
          <TextField
            name="depotAdresse"
            label="Adresse du dépôt"
            value={zone.depotLabel}
            required
            autoComplete="street-address"
            hint="Numéro, rue, code postal et ville. Une nouvelle adresse est localisée par la Base Adresse Nationale ; l'adresse retenue s'affiche ensuite."
          />
          <TextField name="rayonKm" label="Rayon (km)" value={zone.radiusKm} inputMode="decimal" required />
          <CitycodesField
            name="communesIncluses"
            label="Communes toujours incluses (codes INSEE)"
            value={zone.includedCitycodes}
            hint="Même au-delà du rayon. Exemple : 77288 pour Melun."
          />
          <CitycodesField
            name="communesExclues"
            label="Communes toujours exclues (codes INSEE)"
            value={zone.excludedCitycodes}
            hint="Même dans le rayon."
          />
          <Alert tone="info">
            Utilisez le code INSEE de la commune, pas son code postal : un code postal partagé par plusieurs communes est localisé
            sur la commune principale. Les distances déjà calculées ne changent pas ; les nouvelles demandes utilisent la nouvelle
            zone.
          </Alert>
        </ActionForm>
      </Card>
    </div>
  );
}

function CitycodesField({ name, label, value, hint }: { name: string; label: string; value: string[]; hint: string }) {
  const id = `reglage-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea id={id} name={name} className="control font-mono" rows={2} defaultValue={value.join(" ")} aria-describedby={`${id}-aide`} />
      <p id={`${id}-aide`} className="field-hint">
        {hint} Séparez les codes par des espaces ou des virgules.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modèles de messages
// ---------------------------------------------------------------------------

function TemplatesTab({
  items,
  companyName,
  previewValues,
  canApprove,
}: {
  items: TemplateView[];
  companyName: string;
  previewValues: Record<string, string>;
  canApprove: boolean;
}) {
  if (items.length === 0) {
    return <EmptyState icon={<IconMail />} title="Aucun modèle" description="Lancez une fois « pnpm db:seed » pour créer les modèles de départ." />;
  }
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title="Pré-approuvé ou validation à chaque envoi">
        Un modèle pré-approuvé part sans validation au cas par cas (sauf mode simulation). Sinon, chaque message attend dans « À
        valider ». Toute modification du texte retire l&apos;approbation.
      </Alert>
      {items.map((t) => (
        <Card
          key={t.id}
          title={`${t.label} · ${messageChannelLabel(t.channel)}`}
          description={t.description ?? undefined}
          actions={
            t.approved ? <Badge tone="success">Pré-approuvé</Badge> : <Badge tone="warning">Validation à chaque envoi</Badge>
          }
        >
          {t.approved ? (
            <p className="mb-3 text-sm text-muted-foreground">
              {`Approuvé le ${formatDateTime(t.approved.at)}${t.approved.by ? ` par ${t.approved.by}` : ""}.`}
            </p>
          ) : null}
          <TemplateEditor
            template={{
              id: t.id,
              channel: t.channel,
              subject: t.subject,
              body: t.body,
              variables: t.variables,
              approved: t.approved !== null,
              seen: t.seen,
            }}
            saveAction={saveTemplateAction}
            decideAction={decideTemplateAction}
            previewValues={previewValues}
            companyName={companyName}
            canApprove={canApprove}
          />
        </Card>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Champs communs aux onglets suivants
// ---------------------------------------------------------------------------

function SelectField({
  name,
  label,
  value,
  options,
  hint,
}: {
  name: string;
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  hint?: ReactNode;
}) {
  const id = `reglage-${name}`;
  const known = options.some((o) => o.value === value);
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <select id={id} name={name} className="control" defaultValue={value} aria-describedby={hint ? `${id}-aide` : undefined}>
        {known ? null : <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint ? (
        <p id={`${id}-aide`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function TextAreaField({ name, label, value, hint, rows = 3 }: { name: string; label: string; value: string; hint?: ReactNode; rows?: number }) {
  const id = `reglage-${name}`;
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <textarea id={id} name={name} className="control" rows={rows} defaultValue={value} aria-describedby={hint ? `${id}-aide` : undefined} />
      {hint ? (
        <p id={`${id}-aide`} className="field-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function CheckboxField({
  name,
  label,
  checked,
  hint,
  disabled,
  idSuffix,
}: {
  name: string;
  label: string;
  checked: boolean;
  hint?: ReactNode;
  disabled?: boolean;
  idSuffix?: string;
}) {
  const id = idSuffix ? `reglage-${name}-${idSuffix}` : `reglage-${name}`;
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        name={name}
        type="checkbox"
        className="checkbox mt-0.5"
        defaultChecked={checked}
        disabled={disabled}
        aria-describedby={hint ? `${id}-aide` : undefined}
      />
      <div className="min-w-0">
        <label htmlFor={id} className="label">
          {label}
        </label>
        {hint ? (
          <p id={`${id}-aide`} className="field-hint mt-0">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Collecte
// ---------------------------------------------------------------------------

const META_TARGET_OPTIONS = META_TARGET_FIELDS.map((f) => ({ value: f, label: META_TARGET_LABELS[f] }));

function CollecteTab({ collecte, companyName }: { collecte: SettingValue<"collecte">; companyName: string }) {
  // Une cible enregistrée sous un synonyme (« code_postal ») s'affiche sous son nom de champ.
  const mappingRows = Object.entries(collecte.correspondanceFormulaireMeta).map(([key, target]) => [key, resolveMetaTarget(target) ?? target]);
  return (
    <ActionForm action={saveCollecteAction} submitLabel="Enregistrer la collecte">
      <Card title="Message de complément" description="Envoyé quand une demande est incomplète, avec un lien vers un mini-formulaire.">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            name="canalComplement"
            label="Canal préféré"
            value={collecte.canalComplement}
            options={[
              { value: "sms", label: "SMS" },
              { value: "email", label: "Email" },
            ]}
            hint="Quand l'email et le téléphone sont connus. Hors de la plage d'envoi des SMS, l'email est utilisé."
          />
          <TextField
            name="delaiRelanceComplementHeures"
            label="Relance unique après (heures)"
            value={collecte.delaiRelanceComplementHeures}
            inputMode="numeric"
            required
            hint="De 1 à 168 heures (7 jours)."
          />
          <TextField
            name="validiteLienComplementJours"
            label="Validité du lien (jours)"
            value={collecte.validiteLienComplementJours}
            inputMode="numeric"
            required
            hint="De 1 à 60 jours. Les liens déjà envoyés gardent leur date d'expiration."
          />
          <TextField
            name="alerteLeadNonTraiteMinutes"
            label="Alerte demande non traitée (minutes)"
            value={collecte.alerteLeadNonTraiteMinutes}
            inputMode="numeric"
            required
            hint="Alerte Telegram si une demande reste « nouvelle » au-delà de ce délai (5 à 1 440)."
          />
        </div>
      </Card>
      <Card
        title="Textes de consentement"
        description="Conservés avec chaque contact comme preuve de son accord : une modification ne vaut que pour les demandes suivantes."
      >
        <div className="flex flex-col gap-4">
          <TextAreaField
            name="texteConsentementMeta"
            label="Case du formulaire Meta"
            value={collecte.texteConsentementMeta}
            hint={
              <>
                Recopiez EXACTEMENT le texte de la case de votre formulaire instantané Meta. {"{{nom_societe}}"} devient «{" "}
                {withCompanyName("{{nom_societe}}", companyName)} ».
              </>
            }
          />
          <TextAreaField
            name="texteConsentementSite"
            label="Case du formulaire du site"
            value={collecte.texteConsentementSite}
            hint="Texte affiché à côté de la case à cocher de la page « Demande de devis »."
          />
          <TextAreaField
            name="formulairesMetaConsentementObligatoire"
            label="Formulaires Meta dont la case est obligatoire (identifiants)"
            value={collecte.formulairesMetaConsentementObligatoire.join(" ")}
            rows={2}
            hint="Meta ne renvoie pas toujours la réponse à une case obligatoire. N'indiquez ici QUE les formulaires dont la case de consentement est obligatoire : leurs demandes seront considérées comme consenties. Identifiants séparés par des espaces."
          />
        </div>
      </Card>
      <Card
        title="Correspondance du formulaire Meta"
        description="Relie chaque question de votre formulaire instantané à un champ de la fiche. Les questions standard de Meta (nom, email, téléphone, code postal…) sont reconnues même sans ligne ; une question absente reste lisible par l'IA."
      >
        <RowsEditor
          legend="Question Meta → champ de la fiche"
          hint="La clé est l'identifiant de la question dans Meta (ex. « surface » ou « type_de_bien »), pas son libellé affiché."
          columns={[
            { name: "metaCle", label: "Clé de la question Meta", kind: "text", placeholder: "ex. surface" },
            { name: "metaChamp", label: "Champ de la fiche", kind: "select", options: META_TARGET_OPTIONS },
          ]}
          initialRows={mappingRows}
          addLabel="Ajouter une question"
          gridClassName="sm:grid-cols-2"
        />
      </Card>
    </ActionForm>
  );
}

// ---------------------------------------------------------------------------
// Horaires
// ---------------------------------------------------------------------------

function TimeField({ name, label, value, hint }: { name: string; label: string; value: string; hint?: ReactNode }) {
  return <TextField name={name} label={label} value={value} type="time" required hint={hint} />;
}

function HorairesTab({ horaires }: { horaires: SettingValue<"horaires"> }) {
  return (
    <Card title="Horaires" description="Toutes les heures sont celles du fuseau choisi.">
      <ActionForm action={saveHorairesAction} submitLabel="Enregistrer les horaires">
        <SelectField
          name="fuseau"
          label="Fuseau horaire"
          value={horaires.fuseau}
          options={TIME_ZONE_OPTIONS}
          hint="Sert aux heures d'envoi, aux dates affichées aux clients et aux mois des indicateurs."
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <TimeField name="smsDebut" label="SMS à partir de" value={horaires.smsDebut} />
          <TimeField name="smsFin" label="SMS jusqu'à" value={horaires.smsFin} />
          <TimeField name="recapMatin" label="Récapitulatif du matin" value={horaires.recapMatin} hint="Heure de l'email récapitulatif." />
        </div>
        <p className="field-hint mt-0">
          Les SMS automatiques ne partent que dans cette plage. En dehors, le message part par email si l&apos;adresse est connue,
          sinon le SMS attend le début de la plage suivante. Une plage de nuit (début après la fin) est possible.
        </p>
      </ActionForm>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

function NotificationsTab({
  notifications,
  recipients,
  team,
  recapTime,
  lastRecap,
  telegramConfigured,
  emailConfigured,
  whatsappConfigured,
}: {
  notifications: SettingValue<"notifications">;
  recipients: { owners: number; withTelegram: number; withWhatsapp: number };
  team: UserView[];
  recapTime: string;
  lastRecap: LastRecapStatus | null;
  telegramConfigured: boolean;
  emailConfigured: boolean;
  whatsappConfigured: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      {!telegramConfigured ? (
        <Alert tone="warning" title="Telegram non configuré">
          Le jeton du bot (TELEGRAM_BOT_TOKEN) est absent : aucune alerte Telegram ne peut partir.
        </Alert>
      ) : recipients.withTelegram === 0 ? (
        <Alert tone="warning" title="Aucun destinataire Telegram">
          Aucun propriétaire actif n&apos;a d&apos;identifiant Telegram : renseignez-le dans l&apos;onglet{" "}
          <Link href={settingsTabHref("utilisateurs")}>Utilisateurs</Link>.
        </Alert>
      ) : null}
      <Card title="Notifications internes" description="Messages destinés à l'équipe, jamais aux clients.">
        <ActionForm action={saveNotificationsAction} submitLabel="Enregistrer">
          <CheckboxField
            name="telegramActif"
            label="Alertes Telegram"
            checked={notifications.telegramActif}
            hint={`Nouvelle demande, demande à appeler, validation en attente, erreur d'agent. Prénom, prestation, montant et lien seulement : jamais de téléphone ni d'adresse. En mode simulation, elles partent quand même, précédées de [SIMULATION]. Destinataires : ${recipients.withTelegram} propriétaire${recipients.withTelegram > 1 ? "s" : ""} sur ${recipients.owners}.`}
          />
          <CheckboxField
            name="emailRecapActif"
            label="Email récapitulatif du matin"
            checked={notifications.emailRecapActif}
            hint={`Chaque jour aux propriétaires actifs, dans le quart d'heure qui suit ${recapTime} (heure réglée dans « Horaires ») : validations en attente, nouvelles demandes depuis la veille, demandes à appeler, erreurs des agents, coût IA du mois. Prénom, prestation et lien seulement. En mode simulation, il part quand même, avec [SIMULATION] dans l'objet.${emailConfigured ? "" : " L'envoi d'emails (RESEND_API_KEY, EMAIL_FROM) n'est pas configuré : rien ne part."}`}
          />
          <h3 className="mt-6 text-sm font-semibold">Alerte de rappel (rappeler dans les 5 minutes)</h3>
          <p className="field-hint mb-3">
            {whatsappConfigured
              ? `WhatsApp configuré. ${recipients.withWhatsapp} propriétaire${recipients.withWhatsapp > 1 ? "s" : ""} sur ${recipients.owners} ${recipients.withWhatsapp > 1 ? "ont" : "a"} un numéro de téléphone (onglet Utilisateurs) : c'est ce numéro WhatsApp qui reçoit l'alerte. Les autres la reçoivent par Telegram.`
              : "WhatsApp pas encore configuré (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, voir docs/whatsapp.md) : l'alerte part par Telegram en attendant."}
          </p>
          <CheckboxField
            name="alerteRappelActive"
            label="Alerter dès qu'une demande du site ou de Meta arrive"
            checked={notifications.alerteRappelActive}
            hint="Prénom, prestation, commune et lien vers la fiche (bouton « Appeler »). Jamais le téléphone ni l'adresse. WhatsApp d'abord, Telegram en secours. Part aussi en mode simulation : la demande, elle, est réelle."
          />
          <fieldset className="mt-4">
            <legend className="label">Assigner les nouvelles demandes à</legend>
            <p className="field-hint mt-0 mb-2">
              La personne cochée voit la demande dès son arrivée et reçoit l&apos;alerte en plus de vous, sur le numéro de son compte (onglet Utilisateurs). Plusieurs personnes cochées : chacune son tour,
              une demande pour l&apos;une, la suivante pour l&apos;autre. Personne de coché : vous les assignez vous-même. Une demande saisie à la main garde la personne choisie à la saisie.
            </p>
            <div className="flex flex-col gap-2">
              {team.map((u) => (
                <label key={u.id} className="flex items-center gap-3 text-sm">
                  <input type="checkbox" name="assignerNouvellesDemandesA" value={u.id} className="checkbox" defaultChecked={notifications.assignerNouvellesDemandesA.includes(u.id)} />
                  <span>
                    {u.fullName?.trim() || u.email}
                    {whatsappRecipient(u.phone) ? "" : " (sans numéro WhatsApp)"}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <TextField
              name="relancesRappelMinutes"
              label="Relances (minutes après la réception)"
              value={notifications.relancesRappelMinutes.join(", ")}
              hint="Ex. 5, 15. Seulement si personne n'a rappelé (demande passée en « Contacté » ou note d'appel), et seulement aux heures d'appel (plage des SMS, onglet Horaires). Vide : aucune relance."
            />
            <TextField name="whatsappLangue" label="Langue des modèles WhatsApp" value={notifications.whatsappLangue} hint="Celle déclarée chez Meta (fr)." />
            <TextField
              name="whatsappModeleAlerte"
              label="Modèle WhatsApp de l'alerte"
              value={notifications.whatsappModeleAlerte}
              hint="Nom exact du modèle approuvé par Meta (docs/whatsapp.md)."
            />
            <TextField
              name="whatsappModeleRelance"
              label="Modèle WhatsApp de la relance"
              value={notifications.whatsappModeleRelance}
              hint="Nom exact du modèle approuvé par Meta."
            />
            <TextField
              name="whatsappModeleNotification"
              label="Modèle WhatsApp des autres notifications"
              value={notifications.whatsappModeleNotification}
              hint="Devis à valider, erreurs des agents, rapports de la publicité et de la veille… Nom exact du modèle approuvé par Meta (docs/whatsapp.md). Vide : ces notifications ne partent que par Telegram."
            />
          </div>
        </ActionForm>
      </Card>
      <Card
        title="Récapitulatif du matin"
        actions={
          <a href="/reglages/recapitulatif" target="_blank" rel="noopener" className="text-sm">
            Voir un aperçu
            <IconExternalLink className="ml-1 inline size-3.5" />
          </a>
        }
      >
        <p className="text-sm">
          {lastRecap
            ? `Dernier envoi : ${formatDateTime(lastRecap.at)} — ${lastRecap.sent} envoyé${lastRecap.sent > 1 ? "s" : ""}${lastRecap.failed > 0 ? `, ${lastRecap.failed} en échec` : ""}.`
            : "Aucun récapitulatif envoyé pour l'instant."}
        </p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// IA
// ---------------------------------------------------------------------------

const PRICING_URL = "https://platform.claude.com/docs/en/about-claude/pricing";

function AiTab({ ia }: { ia: SettingValue<"ia"> }) {
  const priceRows = Object.entries(ia.prixModeles).map(([model, p]) => [
    model,
    p.entreeUsdParMtok.toLocaleString("fr-FR", { maximumFractionDigits: 4 }),
    p.sortieUsdParMtok.toLocaleString("fr-FR", { maximumFractionDigits: 4 }),
  ]);
  return (
    <ActionForm action={saveAiAction} submitLabel="Enregistrer les réglages de l'IA">
      <Card
        title="Plafond de dépense"
        description="Au-delà du plafond du mois, les agents non critiques s'arrêtent ; les agents critiques continuent. La dépense du mois est sur l'écran Agents."
        actions={
          <Link href="/agents" className="text-sm">
            Voir la dépense
          </Link>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="plafondMensuelEur" label="Plafond mensuel (€)" value={ia.plafondMensuelEur.toLocaleString("fr-FR")} inputMode="decimal" required />
          <TextField
            name="tauxUsdEur"
            label="Taux de change (1 $ = … €)"
            value={ia.tauxUsdEur.toLocaleString("fr-FR", { maximumFractionDigits: 4 })}
            inputMode="decimal"
            required
            hint="Les tarifs sont en dollars ; le coût est suivi en euros."
          />
        </div>
      </Card>
      <Card title="Modèles" description="Un changement de modèle s'applique aux traitements suivants.">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="modeleTri" label="Modèle de tri" value={ia.modeleTri} required hint="Lecture et classement des demandes (agent 1)." />
          <TextField name="modeleRedaction" label="Modèle de rédaction" value={ia.modeleRedaction} required hint="Rédaction des messages et devis (phases suivantes)." />
        </div>
        <Alert tone="info" className="mt-4">
          Avant de changer de modèle, faites vérifier sa qualité sur les cas de test de l&apos;agent 1 (« pnpm eval:collecte »).
        </Alert>
      </Card>
      <Card
        title="Tarifs des modèles"
        description="En dollars par million de jetons. Un modèle sans tarif est compté au tarif le plus cher du tableau."
        actions={
          <a href={PRICING_URL} target="_blank" rel="noopener noreferrer" className="text-sm">
            Tarifs officiels
            <IconExternalLink className="ml-1 inline size-3.5" />
          </a>
        }
      >
        <RowsEditor
          legend="Tarif par modèle"
          columns={[
            { name: "prixModele", label: "Modèle", kind: "text", placeholder: "ex. claude-haiku-5-5" },
            { name: "prixEntree", label: "Entrée ($ / M jetons)", kind: "decimal", placeholder: "0,1" },
            { name: "prixSortie", label: "Sortie ($ / M jetons)", kind: "decimal", placeholder: "0,5" },
          ]}
          initialRows={priceRows}
          addLabel="Ajouter un modèle"
          gridClassName="sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]"
        />
      </Card>
    </ActionForm>
  );
}

// ---------------------------------------------------------------------------
// Utilisateurs
// ---------------------------------------------------------------------------

/** 1000 → « 10 », 1250 → « 12,5 » (valeur d'un champ de pourcentage). */
function percentInput(bp: number): string {
  return String(bp / 100).replace(".", ",");
}

function UsersTab({ items, currentUserId, remuneration }: { items: UserView[]; currentUserId: string; remuneration: SettingValue<"remuneration"> }) {
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="info" title="Créer un compte">
        Les comptes se créent sur le serveur, avec la commande{" "}
        <code className="font-mono text-xs break-words">pnpm user:create-owner -- --email … --name &quot;Prénom Nom&quot;</code> (ajouter{" "}
        <code className="font-mono text-xs whitespace-nowrap">--role employe</code> pour un employé). Elle sert aussi à changer un rôle,
        réinitialiser un mot de passe ou le double facteur.
      </Alert>
      <Card
        title="Rémunération des assistantes"
        description="Un pourcentage du prix hors taxes de la prestation, pour l'assistante qui suit la demande. La somme est acquise une seule fois par demande, quand la première prestation est effectuée."
        actions={
          <Link href="/gains" className="text-sm">
            Voir les sommes
          </Link>
        }
      >
        <ActionForm action={saveRemunerationAction} submitLabel="Enregistrer">
          <CheckboxField
            name="active"
            label="Rémunérer les assistantes au pourcentage"
            checked={remuneration.active}
            idSuffix="remuneration"
            hint="Décoché : aucune nouvelle somme n'est comptée et l'écran « Mes gains » reste vide. Les sommes déjà acquises ne bougent pas."
          />
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <TextField name="taux" label="Taux courant (%)" value={percentInput(remuneration.tauxBp)} inputMode="decimal" idSuffix="remuneration" />
            <TextField
              name="seuil"
              label="Gros chantier à partir de (€)"
              value={centsToInputText(remuneration.seuilGrosChantierCents)}
              inputMode="decimal"
              idSuffix="remuneration"
              hint="Prix hors taxes de la prestation."
            />
            <TextField name="tauxGrosChantier" label="Taux gros chantier (%)" value={percentInput(remuneration.tauxGrosChantierBp)} inputMode="decimal" idSuffix="remuneration" />
          </div>
          <p className="field-hint">Changer un taux ne modifie pas les sommes déjà acquises : il vaut pour les prochaines prestations effectuées.</p>
        </ActionForm>
      </Card>
      {items.length === 0 ? (
        <EmptyState icon={<IconUser />} title="Aucun compte" description="Créez le compte du propriétaire avec la commande ci-dessus." />
      ) : null}
      {items.map((u) => {
        const self = u.id === currentUserId;
        return (
          <Card
            key={u.id}
            title={u.fullName?.trim() || u.email}
            description={`${u.email} · ajouté le ${formatDateTime(u.createdAt)}${u.openLeads ? ` · ${u.openLeads} demande${u.openLeads > 1 ? "s" : ""} en cours` : ""}`}
            actions={
              <div className="flex flex-wrap gap-2">
                {self ? <Badge tone="info">Vous</Badge> : null}
                <Badge tone={u.role === "proprietaire" ? "success" : "neutral"}>{u.role === "proprietaire" ? "Propriétaire" : "Employé"}</Badge>
                {u.active ? null : <Badge tone="danger">Désactivé</Badge>}
              </div>
            }
          >
            <ActionForm action={saveUserAction} submitLabel="Enregistrer">
              <input type="hidden" name="id" value={u.id} />
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField name="fullName" label="Nom affiché" value={u.fullName} idSuffix={u.id} />
                <TextField
                  name="phone"
                  label="Téléphone"
                  value={u.phone}
                  type="tel"
                  inputMode="tel"
                  idSuffix={u.id}
                  hint={u.role === "proprietaire" ? "Numéro WhatsApp qui reçoit l'alerte de rappel (onglet Notifications)." : undefined}
                />
                <TextField
                  name="telegramChatId"
                  label="Identifiant Telegram"
                  value={u.telegramChatId}
                  inputMode="numeric"
                  idSuffix={u.id}
                  hint={
                    u.role === "proprietaire"
                      ? "Reçoit les alertes. Pour le connaître : écrire au bot, puis relever « message.chat.id » (voir le README)."
                      : "Les alertes ne vont qu'aux propriétaires."
                  }
                />
              </div>
              {self ? (
                <>
                  <input type="hidden" name="active" value="on" />
                  <p className="field-hint mt-0">Compte actif. Vous ne pouvez pas désactiver votre propre compte.</p>
                </>
              ) : (
                <CheckboxField
                  name="active"
                  label="Compte actif"
                  checked={u.active}
                  idSuffix={u.id}
                  hint="Décoché : la personne ne peut plus se connecter, dès sa prochaine action. Ses demandes restent assignées."
                />
              )}
            </ActionForm>
          </Card>
        );
      })}
    </div>
  );
}
