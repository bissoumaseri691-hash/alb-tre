import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { firstParam, loginPath, mfaPath, sanitizeNextPath } from "@/lib/auth/paths";
import { getMfaPageState } from "@/lib/auth/session";
import { PageTitle, SignOutForm } from "../../_components/ui";
import { TotpVerifyForm } from "./totp-verify-form";

export const metadata: Metadata = { title: "Code de vérification" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function MfaVerifyPage({ searchParams }: { searchParams: SearchParams }) {
  const suivant = sanitizeNextPath(firstParam((await searchParams).suivant));
  const { user, hasVerifiedTotp } = await getMfaPageState();
  if (!user) redirect(loginPath(suivant));
  if (user.aal === "aal2") redirect(suivant);
  if (!hasVerifiedTotp) redirect(mfaPath(false, suivant));

  return (
    <>
      <PageTitle
        title="Code de vérification"
        description="Ouvrez votre application d'authentification et saisissez le code à 6 chiffres."
      />
      <TotpVerifyForm suivant={suivant} />
      <p className="mt-6 text-xs leading-5 text-zinc-500 dark:text-zinc-400">
        Téléphone perdu ou changé ? Le responsable technique peut réinitialiser votre double authentification
        (commande <code className="font-mono">pnpm user:create-owner -- --email … --reset-mfa</code>).
      </p>
      <SignOutForm />
    </>
  );
}
