import type { Metadata, Viewport } from "next";
import { siteFontClasses } from "@/components/site/fonts";
import "./globals.css";

/**
 * Mise en page racine.
 *
 * Nom d'application NEUTRE : le nom de la société est un réglage en base
 * (`societe.nom`) et n'apparaît que dans les pages qui le lisent. Le titre, le
 * manifeste PWA et les icônes utilisent ce libellé générique.
 *
 * Par défaut, rien n'est indexé par les moteurs de recherche (tableau de bord,
 * liens personnels) ; une page publique peut réactiver l'indexation dans sa propre
 * `metadata` (ex. /confidentialite).
 */

export const metadata: Metadata = {
  applicationName: "Albatre",
  title: {
    default: "Albatre — Gestion des demandes",
    template: "%s · Albatre",
  },
  description: "Gestion des demandes de nettoyage : qualification, devis, relances et interventions.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: { index: false, follow: false },
  },
  // Les numéros sont rendus cliquables explicitement (liens tel:), pas par le navigateur.
  formatDetection: { telephone: false, email: false, address: false },
  appleWebApp: {
    capable: true,
    title: "Albatre",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  // Même valeur que `--brand` dans globals.css et `theme_color` dans manifest.ts.
  themeColor: "#1c2b3a",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="fr" className={`${siteFontClasses} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-background text-foreground">{children}</body>
    </html>
  );
}
