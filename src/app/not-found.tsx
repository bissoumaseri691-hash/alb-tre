import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Page introuvable",
};

/**
 * Page 404. Vue aussi bien par un client (lien de complément expiré, adresse mal
 * recopiée) que par l'équipe : texte neutre, sans détail technique.
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <p className="text-sm font-semibold tracking-wide text-brand uppercase">Erreur 404</p>
      <h1 className="text-2xl font-semibold">Page introuvable</h1>
      <p className="text-muted-foreground">
        Le lien est peut-être incomplet ou n&apos;est plus valable. Si vous l&apos;avez reçu par email ou par
        SMS, vérifiez qu&apos;il a été copié en entier, ou répondez simplement au message reçu.
      </p>
      <p className="text-sm text-muted-foreground">
        Membre de l&apos;équipe ?{" "}
        <Link href="/pipeline" className="font-medium text-brand underline">
          Ouvrir le tableau de bord
        </Link>
      </p>
    </main>
  );
}
