/**
 * Section « Crédit d'impôt » de l'accueil (société de vitres) : affichée seulement si le crédit
 * d'impôt « services à la personne » est activé avec son numéro de déclaration (Réglages > Devis).
 * Elle explique le mécanisme sans donner de prix : les exemples chiffrés sont en haut de page et
 * sur la page dédiée, où le prix facturé reste le plus gros chiffre (arrêté du 17 mars 2015, art. 5).
 */
import Link from "next/link";
import { TAX_CREDIT_COPY, TAX_CREDIT_PATH, taxCreditSteps } from "@/content/site";
import type { SiteTaxCredit } from "@/lib/site/offers";
import { Check } from "./sections";

export function TaxCreditSection({ taxCredit, company }: { taxCredit: SiteTaxCredit | null; company: string }) {
  if (!taxCredit) return null;
  const copy = TAX_CREDIT_COPY;
  return (
    <section id="credit-impot" className="site-section scroll-mt-20" aria-labelledby="titre-credit-impot">
      <div className="site-container">
        <div className="site-tax grid lg:grid-cols-[0.9fr_1.1fr]">
          <div className="site-tax-main space-y-5 p-7 sm:p-10">
            <p className="site-eyebrow text-[#C9A46B]">{copy.eyebrow}</p>
            <h2 id="titre-credit-impot" className="site-h2 text-[#F3EFE7]">
              {copy.title}
            </h2>
            <p className="text-lg leading-relaxed text-[#E4DDD0]">{copy.intro}</p>
            <p className="text-sm leading-relaxed text-[#B8BFC6]">
              {taxCredit.cooperative
                ? `${company} est membre de la coopérative ${taxCredit.cooperative}, déclarée services à la personne sous le numéro ${taxCredit.declaration}.`
                : `Organisme déclaré services à la personne sous le numéro ${taxCredit.declaration}.`}
            </p>
          </div>

          <div className="site-tax-side p-7 sm:p-10">
            <ol className="space-y-6">
              {taxCreditSteps(taxCredit.advance).map((step, i) => (
                <li key={step.title} className="flex gap-4">
                  <span className="site-step shrink-0" aria-hidden="true">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div>
                    <h3 className="font-display text-lg font-semibold">{step.title}</h3>
                    <p className="mt-1 leading-relaxed text-[#3C4956]">{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
            <ul className="mt-8 space-y-2.5 border-t border-[#E4DDD0] pt-6 text-[0.95rem] text-[#3C4956]">
              {copy.conditions.map((c) => (
                <li key={c} className="flex gap-3">
                  <Check />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-[#5B6670]">{copy.excluded}</p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
              <Link href="#devis" className="site-btn site-btn-primary">
                Demander mon devis
              </Link>
              <Link href={TAX_CREDIT_PATH} className="text-sm font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4">
                {copy.pageLink}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
