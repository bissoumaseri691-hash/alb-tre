import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/db";
import { earliestDesiredDate, loadComplementPage, type ComplementPage } from "@/lib/forms";
import { initialComplementFormState } from "@/lib/forms/shared";
import { captureError } from "@/lib/observability";
import { loadPublicCompany } from "../../confidentialite/company";
import { displayCompanyName } from "../../confidentialite/identity";
import { ComplementForm, ContactCompany } from "./complement-form";

export const metadata: Metadata = {
  title: "Compléter votre demande",
  robots: { index: false, follow: false },
  // Le jeton est dans l'URL : il ne doit jamais partir dans l'en-tête Referer.
  referrer: "no-referrer",
};

type PageProps = { params: Promise<{ jeton: string }> };

async function safeLoad(token: string): Promise<ComplementPage | { kind: "erreur" }> {
  try {
    return await loadComplementPage(getDb(), token, new Date());
  } catch (err) {
    captureError(err, { source: "formulaire-complement", etape: "affichage" });
    return { kind: "erreur" };
  }
}

export default async function CompleterPage({ params }: PageProps) {
  const { jeton } = await params;
  const { societe } = await loadPublicCompany();
  const name = displayCompanyName(societe);
  const contact = { phone: societe.telephone.trim(), email: societe.email.trim() };
  const page = await safeLoad(jeton);

  switch (page.kind) {
    case "lien_invalide":
      return (
        <article className="space-y-4">
          <h1 className="text-2xl font-semibold">Ce lien n&apos;est plus valable</h1>
          <p>
            Le lien que vous avez suivi est incomplet ou a expiré. Pas d&apos;inquiétude : votre demande est conservée.
          </p>
          <ContactCompany {...contact} name={name} />
        </article>
      );
    case "deja_complete":
      return (
        <article className="space-y-4">
          <h1 className="text-2xl font-semibold">Votre demande est déjà complète</h1>
          <p>Nous avons toutes les informations nécessaires : il n&apos;y a plus rien à remplir. Merci !</p>
          <p className="text-muted-foreground">Un membre de l&apos;équipe de {name} vous recontacte pour la suite.</p>
          <Link href="/demande" className="inline-block underline">
            Faire une nouvelle demande
          </Link>
        </article>
      );
    case "erreur":
      return (
        <article className="space-y-4">
          <h1 className="text-2xl font-semibold">Page momentanément indisponible</h1>
          <p>Réessayez dans quelques minutes.</p>
          <ContactCompany {...contact} name={name} />
        </article>
      );
    case "formulaire":
      return (
        <article className="space-y-6">
          <header className="space-y-2">
            <h1 className="text-2xl font-semibold">Quelques précisions pour votre devis</h1>
            <p>
              Il nous manque {page.view.missing.length > 1 ? "quelques informations" : "une information"} pour préparer
              votre devis{page.view.serviceLabel ? <> ({page.view.serviceLabel})</> : null}. Cela ne prend
              qu&apos;une minute.
            </p>
            <p className="text-sm text-muted-foreground">
              Ce lien vous a été envoyé par l&apos;assistant automatique de {name}.
            </p>
          </header>
          <ComplementForm
            token={jeton}
            view={page.view}
            initialState={initialComplementFormState(page.view.values)}
            minDate={earliestDesiredDate(new Date())}
            contact={{ ...contact, name }}
          />
        </article>
      );
  }
}
