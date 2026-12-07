/**
 * Section « Crédit d'impôt » de l'accueil (société de vitres) : affichée seulement si le crédit
 * d'impôt « services à la personne » est activé avec son numéro de déclaration (Réglages > Devis).
 * L'exemple chiffré vient de la grille (prix d'une fenêtre) et du taux légal, jamais d'un texte.
 */
import Link from "next/link";
import { TAX_CREDIT_COPY } from "@/content/site";
import { afterTaxCreditCents } from "@/lib/pricing/tax-credit";
import { euros } from "@/lib/site/prices";
import { Check } from "./sections";

export function TaxCreditSection({ sapDeclaration, windowFromCents }: { sapDeclaration: string | null; windowFromCents: number | null }) {
  if (!sapDeclaration) return null;
  const copy = TAX_CREDIT_COPY;
  return (
    <section id="credit-impot" className="site-section scroll-mt-20" aria-labelledby="titre-credit-impot">
      <div className="site-container">
        <div className="site-tax grid lg:grid-cols-[0.9fr_1.1fr]">
          <div className="site-tax-main space-y-5 p-7 sm:p-10">
            <p className="site-eyebrow text-[#C9A46B]">{copy.eyebrow}</p>
            <h2 id="titre-credit-impot" className="site-h2 text-[#F3EFE7]">
              <span className="block text-[4.5rem] leading-none text-[#C9A46B] sm:text-[5.5rem]">{copy.rate}</span>
              <span className="mt-3 block">{copy.title}</span>
            </h2>
            <p className="text-lg leading-relaxed text-[#E4DDD0]">{copy.intro}</p>
            {windowFromCents !== null ? (
              <p className="rounded-xl border border-[#C9A46B]/50 px-4 py-3 text-[#F3EFE7]">
                Exemple : une fenêtre à <strong className="whitespace-nowrap">{euros(windowFromCents)}</strong> vous revient à{" "}
                <strong className="whitespace-nowrap text-[#C9A46B]">{euros(afterTaxCreditCents(windowFromCents))}</strong> après crédit d&apos;impôt.
              </p>
            ) : null}
            <p className="text-sm text-[#B8BFC6]">Organisme déclaré «&nbsp;services à la personne&nbsp;», n°&nbsp;{sapDeclaration}.</p>
          </div>

          <div className="site-tax-side p-7 sm:p-10">
            <ol className="space-y-6">
              {copy.steps.map((step, i) => (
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
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
              <Link href="#devis" className="site-btn site-btn-primary">
                Demander mon devis
              </Link>
              <a href={copy.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-[#1C2B3A] underline decoration-[#C9A46B] decoration-2 underline-offset-4">
                {copy.sourceLabel}
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
