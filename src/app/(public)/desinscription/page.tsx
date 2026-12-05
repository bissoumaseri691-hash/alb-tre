import type { Metadata } from "next";
import { readUnsubscribeToken, maskUnsubscribeTarget, type UnsubscribeTarget } from "@/lib/messaging/unsubscribe";
import { captureError } from "@/lib/observability";
import { loadPublicCompany } from "../confidentialite/company";
import { displayCompanyName } from "../confidentialite/identity";
import { UnsubscribeForm } from "./unsubscribe-form";

export const metadata: Metadata = {
  title: "Désinscription",
  description: "Ne plus recevoir de messages automatiques.",
  robots: { index: false, follow: false },
  // Le jeton est dans l'URL : il ne doit jamais partir dans l'en-tête Referer.
  referrer: "no-referrer",
};

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

function safeRead(token: string | undefined): UnsubscribeTarget | null {
  try {
    return readUnsubscribeToken(token);
  } catch (err) {
    // Secret de signature absent ou invalide : configuration à corriger, lien traité comme invalide.
    captureError(err, { source: "desinscription", etape: "lecture-jeton" });
    return null;
  }
}

export default async function DesinscriptionPage({ searchParams }: PageProps) {
  const raw = (await searchParams).t;
  const token = Array.isArray(raw) ? raw[0] : raw;
  const { societe } = await loadPublicCompany();
  const name = displayCompanyName(societe);
  const target = token ? safeRead(token) : null;

  if (!token || !target) {
    const email = societe.email.trim();
    const phone = societe.telephone.trim();
    return (
      <article className="space-y-4">
        <h1 className="text-2xl font-semibold">Lien de désinscription invalide</h1>
        <p>
          Ce lien est incomplet ou n&apos;est plus valable. Si vous ne souhaitez plus recevoir de messages de {name},
          contactez-nous : nous enregistrerons votre demande sans délai.
        </p>
        {email || phone ? (
          <ul className="list-disc space-y-1 pl-5">
            {email ? (
              <li>
                Par email :{" "}
                <a className="font-medium text-brand underline" href={`mailto:${email}`}>
                  {email}
                </a>
              </li>
            ) : null}
            {phone ? (
              <li>
                Par téléphone :{" "}
                <a className="font-medium text-brand underline" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>
                  {phone}
                </a>
              </li>
            ) : null}
          </ul>
        ) : (
          <p>Vous pouvez aussi répondre directement au message reçu.</p>
        )}
      </article>
    );
  }

  return (
    <article className="space-y-5">
      <h1 className="text-2xl font-semibold">Ne plus recevoir nos messages</h1>
      <p>
        Vous ne souhaitez plus recevoir de messages automatiques de {name}{" "}
        {target.kind === "email" ? "à l'adresse" : "au numéro"} <strong>{maskUnsubscribeTarget(target)}</strong> ?
        Confirmez ci-dessous : votre demande sera prise en compte immédiatement.
      </p>
      <UnsubscribeForm token={token} companyName={name} />
      <p className="text-sm text-muted-foreground">
        Si votre demande est en cours, un membre de l&apos;équipe peut encore vous répondre personnellement à son sujet.
      </p>
    </article>
  );
}
