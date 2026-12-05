import type { Metadata } from "next";
import { NEW_PASSWORD_PATH } from "@/lib/auth/paths";
import { requireUser } from "@/lib/auth/session";
import { PageTitle, SignOutForm } from "../../_components/ui";
import { NewPasswordForm } from "./new-password-form";

export const metadata: Metadata = { title: "Nouveau mot de passe" };

/**
 * Choix d'un nouveau mot de passe (après un lien de réinitialisation ou d'invitation).
 * Le propriétaire passe d'abord par le double facteur (requireUser).
 */
export default async function NewPasswordPage() {
  const user = await requireUser({ suivant: NEW_PASSWORD_PATH });
  return (
    <>
      <PageTitle title="Nouveau mot de passe" description="Choisissez le mot de passe de votre compte." />
      <NewPasswordForm email={user.email} />
      <SignOutForm />
    </>
  );
}
