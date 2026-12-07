import type { Metadata } from "next";
import { QuoteCard } from "@/components/site/quote-card";
import { Breadcrumbs, CheckList, breadcrumbJsonLd, type Crumb } from "@/components/site/sections";
import { howItWorks, siteTheme } from "@/content/site";
import { earliestDesiredDate } from "@/lib/forms";
import { serviceOptionsFor } from "@/lib/forms/shared";
import { isServiceKey, isWindowPlace, offeredWindowPlaces, windowPlacesForService, type WindowPlace } from "@/lib/domain";
import { mainCitiesLabel, serializeJsonLd } from "@/lib/site/identity";
import { prepareDemandeForm, preselectedService } from "@/lib/site/form";
import { preselectedFrequency } from "@/lib/site/formulas";
import { loadSiteContext } from "@/lib/site/load";
import { DemandeForm } from "./demande-form";

/**
 * Formulaire complet du site. Société qui ne fait que des vitres : le formulaire vitres en
 * étapes (le plus détaillé). Sinon : le formulaire complet toutes prestations.
 * `?lieu=…` ou `?service=…` présélectionnent le besoin (URL canonique : /demande).
 */
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const CRUMBS: Crumb[] = [
  { name: "Accueil", path: "/" },
  { name: "Demande de devis", path: "/demande" },
];

function windowsOnly(offered: readonly string[]): boolean {
  return offeredWindowPlaces(offered).length > 0 && siteTheme(offered) === "vitres";
}

export async function generateMetadata(): Promise<Metadata> {
  const { identity, indexable, offered } = await loadSiteContext();
  const city = identity.mainCities[0] ?? identity.city;
  const vitres = windowsOnly(offered);
  const title = vitres
    ? `Devis gratuit de lavage de vitres${city ? ` à ${city}` : ""} | ${identity.name}`
    : `Demande de devis de nettoyage | ${identity.name}`;
  const description = vitres
    ? "Décrivez vos vitres en 3 étapes : nombre et type de vitres, accès, photos. Devis gratuit et sans engagement, préparé à partir de vos réponses."
    : "Décrivez votre besoin de nettoyage en quelques minutes : nous vous recontactons pour établir votre devis gratuit.";
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: "/demande" },
    robots: indexable ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: { type: "website", locale: "fr_FR", siteName: identity.name, title, description, url: "/demande" },
  };
}

function preselectedPlace(params: Record<string, string | string[] | undefined>): WindowPlace | undefined {
  const lieu = Array.isArray(params.lieu) ? params.lieu[0] : params.lieu;
  if (isWindowPlace(lieu)) return lieu;
  const service = preselectedService(params.service);
  if (!isServiceKey(service)) return undefined;
  const places = windowPlacesForService(service);
  return places.length === 1 ? places[0] : undefined;
}

export default async function DemandePage({ searchParams }: Props) {
  const [{ identity, siteUrl, offered, autoReply }, params] = await Promise.all([loadSiteContext(), searchParams]);
  const form = await prepareDemandeForm("formulaire-demande");
  const vitres = windowsOnly(offered);

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd(CRUMBS, siteUrl)) }} />
      <section className="site-hero">
        {/* Téléphone : titre et introduction, puis le formulaire tout de suite, les garanties et les
            étapes ensuite (la colonne de gauche s'efface avec « contents »). Ordinateur : texte à
            gauche (collant), formulaire à droite. */}
        <div className="site-container grid items-start gap-8 py-8 sm:gap-10 sm:py-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14 lg:py-16">
          <div className="contents lg:block lg:space-y-6 lg:sticky lg:top-28 lg:pt-2">
            <div className="order-1 space-y-6">
              <Breadcrumbs items={CRUMBS} />
              <h1 className="site-h1">{vitres ? "Votre devis de lavage de vitres" : "Demande de devis"}</h1>
              <span className="site-vein" aria-hidden="true" />
              <p className="max-w-xl text-lg leading-relaxed text-[#3C4956]">
                {vitres
                  ? "Quelques questions simples sur vos vitres, et des photos si vous le pouvez : c'est ce qui nous permet de vous envoyer un devis juste, sans visite dans la plupart des cas."
                  : "Décrivez votre besoin en quelques minutes. Plus votre demande est précise, plus nous pourrons vous répondre rapidement."}
              </p>
            </div>
            <div className="order-3 space-y-6">
              <CheckList items={["Gratuit et sans engagement", "Aucun prix au hasard : un devis préparé à partir de vos réponses", "Vos données ne servent qu'à traiter votre demande"]} />
              <ol className="space-y-4 border-t border-[#DDD5C6] pt-6">
                {howItWorks(autoReply).map((step, i) => (
                  <li key={step.title} className="flex gap-4">
                    <span className="font-display text-sm font-semibold text-[#1C2B3A]" aria-hidden="true">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span>
                      <strong className="block font-semibold">{step.title}</strong>
                      <span className="text-[#3C4956]">{step.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="text-sm text-[#5B6670]">
                {autoReply
                  ? `Vous recevrez d'abord un message de l'assistant automatique de ${identity.name}, puis un membre de l'équipe prendra le relais.`
                  : "Un membre de l'équipe vous rappelle rapidement pour préparer votre devis."}
              </p>
            </div>
          </div>

          <div className="order-2 min-w-0 lg:order-none">
            {vitres || !form ? (
              <QuoteCard
                form={form}
                identity={identity}
                offered={offered}
                mode="vitres"
                title="Décrivez vos vitres"
                defaultPlace={preselectedPlace(params)}
                defaultFrequency={preselectedFrequency(params.frequence)}
              />
            ) : (
              <div id="devis" className="site-form-card scroll-mt-24">
                <DemandeForm
                  initialState={form}
                  minDate={earliestDesiredDate(new Date())}
                  serviceOptions={serviceOptionsFor(offered)}
                />
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
