import { ActionForm } from "@/components/ui/action-form";
import { Alert } from "@/components/ui/feedback";
import { Card } from "@/components/ui/page";
import type { SettingValue } from "@/lib/settings";
import { saveAdsAction } from "./actions";

function euros(cents: number): string {
  const e = Math.trunc(cents / 100);
  const c = cents % 100;
  return c === 0 ? String(e) : `${e},${String(c).padStart(2, "0")}`;
}

function Field({ name, label, value, hint, inputMode = "decimal" }: { name: string; label: string; value: string; hint?: string; inputMode?: "decimal" | "numeric" }) {
  const id = `pub-${name}`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input id={id} name={name} inputMode={inputMode} defaultValue={value} className="control" aria-describedby={hint ? `${id}-aide` : undefined} />
      {hint ? (
        <p id={`${id}-aide`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** Réglages de l'agent 4 : il lit et propose ; il ne crée, n'active et ne dépense rien. */
export function AdsTab({ pub, tokenConfigured, capiConfigured }: { pub: SettingValue<"publicite">; tokenConfigured: boolean; capiConfigured: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      {!tokenConfigured ? (
        <Alert tone="info">
          Jeton Meta absent : ajoutez META_ADS_ACCESS_TOKEN (utilisateur système du Business Manager, permission ads_read) dans les
          variables d&apos;environnement de Vercel. Tant qu&apos;il manque, l&apos;agent 4 ne lit rien.
        </Alert>
      ) : null}
      <Card
        title="Publicité Meta"
        description="L'agent 4 lit les résultats chaque heure, envoie le rapport du matin et les alertes sur Telegram. Il ne crée, n'active et ne dépense rien sans votre clic."
      >
        <ActionForm action={saveAdsAction} submitLabel="Enregistrer">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field name="compteId" label="Compte publicitaire" value={pub.compteId} inputMode="numeric" hint="Identifiant affiché dans le Gestionnaire de publicités (« act_ » accepté)." />
            <Field name="heureRapport" label="Heure du rapport quotidien" value={String(pub.heureRapport)} inputMode="numeric" hint="Heure locale, de 0 à 23 (7 par défaut)." />
            <Field name="plafondJour" label="Plafond de budget par jour (€)" value={euros(pub.plafondJourCents)} hint="Aucune proposition de budget au-delà. Réglez aussi le plafond du compte dans Meta." />
            <Field name="seuilDepenseJour" label="Alerte si la dépense du jour dépasse (€)" value={euros(pub.seuilDepenseJourCents)} hint="0 : pas d'alerte de dépense." />
            <Field name="seuilCoutParDevis" label="Coût par devis validé jugé trop élevé (€)" value={euros(pub.seuilCoutParDevisCents)} hint="Au-delà, l'agent proposera de couper la pub (vous décidez)." />
            <Field name="minLeadsAvantCoupure" label="… après au moins (leads)" value={String(pub.minLeadsAvantCoupure)} inputMode="numeric" />
            <Field
              name="pixelId"
              label="Pixel pour les étapes du CRM"
              value={pub.pixelId}
              inputMode="numeric"
              hint={`Gestionnaire d'événements. Les étapes (reçue, qualifiée, devis validé, signée) sont renvoyées à Meta${capiConfigured ? "" : " quand le jeton META_CAPI_ACCESS_TOKEN sera ajouté"}.`}
            />
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
