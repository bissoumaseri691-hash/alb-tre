/**
 * Prix d'un cas type et ce qu'il en reste après le crédit d'impôt « services à la personne ».
 * Les montants viennent du moteur de prix (`publicPrices`), jamais d'un texte.
 *
 * Règle d'affichage (arrêté du 17 mars 2015, art. 5, contrôlé par la DGCCRF) : l'avantage fiscal
 * est détaché du prix et écrit plus petit que lui. Le prix facturé reste donc le plus gros chiffre,
 * il n'est jamais barré, et le reste à charge est dans un panneau à part.
 */
import Link from "next/link";
import { euros, type TaxCreditExample } from "@/lib/site/prices";

export function TaxCreditTicket({ example, className = "" }: { example: TaxCreditExample; className?: string }) {
  return (
    <div className={`site-ticket ${className}`}>
      <p className="site-ticket-price">
        <span className="site-ticket-label">
          {example.title}
          <span className="font-normal">, {lowerFirst(example.detail)}</span>
        </span>
        <span className="site-ticket-amount">
          {euros(example.priceCents)} <small>TTC</small>
        </span>
      </p>
      <p className="site-ticket-credit">
        <span className="site-ticket-label">Après crédit d&apos;impôt de 50&nbsp;%</span>
        <span className="site-ticket-rest">
          <strong>{euros(example.afterCents)}</strong> à votre charge
        </span>
      </p>
    </div>
  );
}

/**
 * Version discrète, pour le haut de l'accueil : une ligne qui mène à la page d'explication. Même
 * règle : le prix facturé en plus gros, la part du crédit d'impôt à part et plus petite.
 */
export function TaxCreditLine({ example, href }: { example: TaxCreditExample; href: string }) {
  return (
    <Link href={href} className="site-taxline">
      <span className="site-taxline-price">
        {example.title} <strong>{euros(example.priceCents)}</strong> TTC
      </span>
      <span className="site-taxline-credit">
        <strong>{euros(example.afterCents)}</strong> après crédit d&apos;impôt
      </span>
      <span className="site-taxline-detail">{example.detail}</span>
    </Link>
  );
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
