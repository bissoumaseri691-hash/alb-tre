import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import { Logo } from "@/components/site/logo";
import { loadPublicCompany } from "./confidentialite/company";
import { displayCompanyName, safeBrandColor } from "./confidentialite/identity";
import { publicUrl } from "@/lib/site/identity";

/**
 * Coquille des pages publiques (/demande, /completer/…, /desinscription,
 * /confidentialite) : en-tête au nom de la société (réglage en base), pied de page
 * avec Instagram (s'il est réglé) et le lien vers la politique de confidentialité.
 * Base indisponible : libellé neutre (voir loadPublicCompany).
 * La couleur principale de la société remplace `--brand` dans ces pages.
 */
export default async function PublicLayout({ children }: { children: ReactNode }) {
  const { societe } = await loadPublicCompany();
  const name = displayCompanyName(societe);
  const brandStyle = { "--brand": safeBrandColor(societe.couleurPrincipale) } as CSSProperties;
  const phone = societe.telephone.trim();
  const instagram = publicUrl(societe.lienInstagram);

  return (
    <div className="flex min-h-full flex-1 flex-col" style={brandStyle}>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-4 py-4">
          <Logo name={name} size="compact" />
          {phone ? (
            <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="text-sm font-medium text-muted-foreground">
              {phone}
            </a>
          ) : null}
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">{children}</main>

      <footer className="border-t border-border bg-card">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>{name}</span>
          <nav aria-label="Informations légales" className="flex flex-wrap gap-x-5 gap-y-2">
            {instagram ? (
              <a href={instagram} className="underline hover:text-foreground" rel="noopener noreferrer me">
                Instagram
              </a>
            ) : null}
            <Link href="/confidentialite" className="underline hover:text-foreground">
              Politique de confidentialité
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
