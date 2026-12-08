/**
 * Section « Formules » de l'accueil : une carte par rythme de passage, avec la remise lue dans la
 * grille tarifaire (jamais écrite dans le code). Le bouton ouvre le formulaire de l'accueil avec
 * le rythme déjà choisi (`/?frequence=…#devis`). Mention du crédit d'impôt seulement s'il est
 * activé avec son numéro de déclaration.
 */
import Link from "next/link";
import { FORMULAS_COPY } from "@/content/site";
import { formulaDiscountScope, type SiteFormula } from "@/lib/site/formulas";
import { Check } from "./sections";

export function FormulasSection({ formulas, taxCredit, pricesLink = false }: { formulas: readonly SiteFormula[]; taxCredit: boolean; pricesLink?: boolean }) {
  if (formulas.length === 0) return null;
  const copy = FORMULAS_COPY;
  const scope = formulaDiscountScope(formulas);
  const fromSecond = formulas.some((f) => f.fromSecond);
  return (
    <section id="formules" className="site-section scroll-mt-20" aria-labelledby="titre-formules">
      <div className="site-container">
        <div className="max-w-2xl space-y-4">
          <p className="site-eyebrow">{copy.eyebrow}</p>
          <h2 id="titre-formules" className="site-h2">
            {copy.title}
          </h2>
          <p className="text-lg text-[#3C4956]">{copy.intro.replace("{portee}", scope)}</p>
        </div>
        <ul className={`mt-12 grid gap-5 ${formulas.length === 3 ? "md:grid-cols-3" : formulas.length === 2 ? "md:grid-cols-2" : ""}`}>
          {formulas.map((f) => {
            const item = copy.items[f.frequency];
            const highlighted = f.frequency === copy.highlighted;
            return (
              <li
                key={f.frequency}
                className={`site-card relative flex flex-col p-6 text-center sm:p-8 ${highlighted ? "border-2 border-[#C9A46B]" : ""}`}
              >
                {highlighted ? (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-[#1C2B3A] px-3 py-1 text-xs font-semibold uppercase tracking-wide text-[#F3EFE7]">
                    {copy.highlight}
                  </span>
                ) : null}
                <h3 className="font-display text-xl font-semibold">{item.name}</h3>
                <p className="mt-1 text-[#5B6670]">{item.rhythm}</p>
                <p className="mt-6 font-display text-5xl font-semibold text-[#1C2B3A]">{f.discountLabel}</p>
                <p className="mt-1 font-semibold text-[#3C4956]">{scope}</p>
                <p className="mt-5 flex-1 leading-relaxed text-[#3C4956]">{item.text}</p>
                <Link
                  href={`/?frequence=${f.frequency}#devis`}
                  className={`site-btn mt-6 ${highlighted ? "site-btn-primary" : "site-btn-ghost"}`}
                  aria-label={`${copy.cta} : formule ${item.name}`}
                >
                  {copy.cta}
                </Link>
              </li>
            );
          })}
        </ul>
        {taxCredit ? (
          <p className="mx-auto mt-8 flex max-w-3xl justify-center gap-3 text-[1.02rem] font-semibold text-[#1C2B3A]">
            <Check />
            <span>{copy.taxCredit}</span>
          </p>
        ) : null}
        <p className="mt-6 text-center text-sm text-[#5B6670]">{fromSecond ? `${copy.noteFromSecond} ${copy.note}` : copy.note}</p>
        {pricesLink ? (
          <p className="mt-4 text-center">
            <Link href="/tarifs" className="site-link-arrow">
              Voir tous nos tarifs
            </Link>
          </p>
        ) : null}
      </div>
    </section>
  );
}
