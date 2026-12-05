import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { firstParam, loginPath, mfaPath, sanitizeNextPath } from "@/lib/auth/paths";
import { getMfaPageState } from "@/lib/auth/session";
import { PageTitle, SignOutForm } from "../../_components/ui";
import { TotpEnrollment } from "./totp-enrollment";

export const metadata: Metadata = { title: "Activer la double authentification" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function MfaEnrollPage({ searchParams }: { searchParams: SearchParams }) {
  const suivant = sanitizeNextPath(firstParam((await searchParams).suivant));
  const { user, hasVerifiedTotp } = await getMfaPageState();
  if (!user) redirect(loginPath(suivant));
  if (user.aal === "aal2") redirect(suivant);
  // Un facteur est déjà configuré : on vérifie le code (en ajouter un exigerait aal2).
  if (hasVerifiedTotp) redirect(mfaPath(true, suivant));

  return (
    <>
      <PageTitle
        title="Double authentification"
        description={
          user.role === "proprietaire"
            ? "Obligatoire pour le compte du dirigeant : à chaque connexion, un code de votre téléphone vous sera demandé en plus du mot de passe."
            : "Protégez votre compte : à chaque connexion, un code de votre téléphone vous sera demandé en plus du mot de passe."
        }
      />
      <TotpEnrollment suivant={suivant} />
      <SignOutForm />
    </>
  );
}
