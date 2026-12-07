import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { getDb } from "@/db";
import { captureError } from "@/lib/observability";
import { getSetting, SETTINGS_DEFAULTS, type SettingValue } from "@/lib/settings";
import { loadSiteContext } from "@/lib/site/load";

/**
 * Mentions légales (loi pour la confiance dans l'économie numérique, art. 6) : éditeur,
 * directeur de la publication, hébergeur. Tout vient des réglages « Société » ; un champ vide
 * est signalé « à compléter » pour être vu avant la mise en ligne (ETAT.md).
 */
export async function generateMetadata(): Promise<Metadata> {
  const { identity } = await loadSiteContext();
  return {
    title: { absolute: `Mentions légales | ${identity.name}` },
    alternates: { canonical: "/mentions-legales" },
    // Page obligatoire mais sans intérêt dans les résultats de recherche.
    robots: { index: false, follow: true },
  };
}

async function loadCompany(): Promise<SettingValue<"societe">> {
  try {
    return await getSetting(getDb(), "societe");
  } catch (err) {
    captureError(err, { source: "site", etape: "mentions-legales" });
    return structuredClone(SETTINGS_DEFAULTS.societe);
  }
}

function Value({ children }: { children: string }) {
  const v = children.trim();
  return v ? <>{v}</> : <span className="text-[#8A806F]">[à compléter]</span>;
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <div className="space-y-2 leading-relaxed text-[#3C4956]">{children}</div>
    </section>
  );
}

export default async function MentionsLegalesPage() {
  // loadSiteContext() d'abord : il appelle connection() (rendu à la requête, jamais au build).
  const { identity, pixelId } = await loadSiteContext();
  const company = await loadCompany();
  return (
    <div className="site-section">
      <div className="site-container max-w-3xl space-y-10">
        <div className="space-y-4">
          <h1 className="site-h2">Mentions légales</h1>
          <span className="site-vein" aria-hidden="true" />
        </div>

        <Block title="Éditeur du site">
          <p>
            <strong className="text-[#1C2B3A]">{identity.legalName ?? identity.name}</strong>
            {identity.legalName && identity.legalName !== identity.name ? ` (nom commercial : ${identity.name})` : ""}
          </p>
          <p>
            Forme juridique : <Value>{company.formeJuridique}</Value>
          </p>
          <p>
            Siège : <Value>{company.adressePublique.trim() || company.adresse}</Value>
          </p>
          <p>
            SIRET : <Value>{company.siret}</Value>
            {company.rcs.trim() ? ` · ${company.rcs.trim()}` : ""}
          </p>
          <p>
            Téléphone : <Value>{company.telephone}</Value> · Email : <Value>{company.email}</Value>
          </p>
        </Block>

        <Block title="Directeur de la publication">
          <p>
            <Value>{company.directeurPublication}</Value>
          </p>
        </Block>

        <Block title="Hébergeur">
          <p>
            <Value>{company.hebergeur}</Value>
          </p>
        </Block>

        <Block title="Données personnelles">
          <p>
            Les informations envoyées par les formulaires servent uniquement à traiter votre demande. Vos droits (accès,
            rectification, effacement, opposition) et la durée de conservation sont détaillés dans la{" "}
            <Link href="/confidentialite" className="underline underline-offset-2">
              politique de confidentialité
            </Link>
            .
          </p>
        </Block>

        {/* Le texte suit le réglage : avec un pixel Meta (Réglages > Publicité), il ne dit plus « aucun cookie publicitaire ». */}
        <Block title="Cookies">
          {pixelId ? (
            <p>
              Des cookies techniques, indispensables, sont utilisés pour l&apos;espace réservé à l&apos;équipe et pour
              mémoriser votre choix. Le pixel de Meta (Facebook, Instagram), qui mesure nos publicités, n&apos;est chargé
              qu&apos;avec votre accord, demandé par un bandeau : sans accord, aucun cookie publicitaire n&apos;est déposé.
              Vous pouvez changer d&apos;avis à tout moment par le lien « Cookies » en bas de page. Détail dans notre{" "}
              <Link href="/confidentialite#cookies" className="underline underline-offset-2">
                politique de confidentialité
              </Link>
              .
            </p>
          ) : (
            <p>
              Ce site ne dépose ni cookie publicitaire ni cookie de mesure d&apos;audience. Seuls des cookies techniques,
              indispensables, sont utilisés pour l&apos;espace réservé à l&apos;équipe.
            </p>
          )}
        </Block>

        <Block title="Propriété intellectuelle">
          <p>
            Les textes, le logo et les éléments graphiques de ce site appartiennent à {identity.legalName ?? identity.name}. Toute
            reproduction sans autorisation est interdite.
          </p>
        </Block>
      </div>
    </div>
  );
}
