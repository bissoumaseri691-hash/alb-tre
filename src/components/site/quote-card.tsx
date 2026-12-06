/**
 * Carte « Votre devis gratuit » des pages du site : formulaire vitres en étapes (pages consacrées
 * aux vitres, ou accueil d'une société qui ne fait que des vitres), formulaire court sinon. Sans formulaire disponible
 * (configuration incomplète), le téléphone est proposé à la place.
 */
import { siteTheme } from "@/content/site";
import { offeredWindowPlaces, type WindowFrequency, type WindowPlace } from "@/lib/domain";
import { serviceOptionsFor, type DemandeFormState } from "@/lib/forms/shared";
import type { SiteIdentity } from "@/lib/site/identity";
import { QuickDemandeForm } from "./quick-demande-form";
import { WindowQuoteForm } from "./window-quote-form";

export function QuoteCard({
  form,
  identity,
  offered,
  title = "Votre devis gratuit",
  subtitle = "3 étapes courtes, sans engagement.",
  defaultPlace,
  defaultFrequency,
  defaultService,
  defaultPostcode,
  defaultCity,
  mode = "auto",
}: {
  form: DemandeFormState | null;
  identity: SiteIdentity;
  offered: readonly string[];
  title?: string;
  subtitle?: string;
  defaultPlace?: WindowPlace;
  /** Formulaire vitres seulement : rythme présélectionné (bouton d'une formule). */
  defaultFrequency?: WindowFrequency;
  /** Formulaire court seulement : prestation présélectionnée. */
  defaultService?: string;
  defaultPostcode?: string;
  defaultCity?: string;
  /**
   * `vitres` : page consacrée aux vitres (commune, prestation, zone), toujours le formulaire
   * vitres. `auto` (accueil) : formulaire vitres seulement si la société ne fait que des vitres.
   */
  mode?: "auto" | "vitres";
}) {
  const places = offeredWindowPlaces(offered);
  const windowsOnly = places.length > 0 && (mode === "vitres" || siteTheme(offered) === "vitres");
  const serviceOptions = serviceOptionsFor(offered);
  return (
    <div id="devis" className="site-form-card scroll-mt-24">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      <p className="mb-5 mt-1.5 text-[#5B6670]">{windowsOnly ? subtitle : "Réponse rapide, sans engagement."}</p>
      {!form ? (
        <p role="alert" className="rounded-xl border border-[#DDD5C6] bg-[#F3EFE7] p-4">
          Le formulaire est momentanément indisponible.
          {identity.phoneHref ? (
            <>
              {" "}
              Appelez-nous au{" "}
              <a href={identity.phoneHref} className="font-semibold underline">
                {identity.phone}
              </a>
              .
            </>
          ) : (
            " Réessayez dans quelques minutes."
          )}
        </p>
      ) : windowsOnly ? (
        <WindowQuoteForm
          key={`${defaultPlace ?? "aucun"}-${defaultFrequency ?? "aucune"}`}
          initialState={form}
          places={places}
          defaultPlace={defaultPlace && places.includes(defaultPlace) ? defaultPlace : undefined}
          defaultFrequency={defaultFrequency}
          defaultPostcode={defaultPostcode}
          defaultCity={defaultCity}
        />
      ) : (
        <QuickDemandeForm
          key={defaultService ?? "aucune"}
          initialState={form}
          serviceOptions={serviceOptions}
          defaultService={defaultService ?? (serviceOptions.length === 2 ? serviceOptions[0].value : undefined)}
        />
      )}
    </div>
  );
}
