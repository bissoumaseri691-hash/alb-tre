import type { Metadata } from "next";
import { PageTitle } from "../_components/ui";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Mot de passe oublié" };

export default function ForgotPasswordPage() {
  return (
    <>
      <PageTitle
        title="Mot de passe oublié"
        description="Saisissez votre adresse email : vous recevrez un lien pour choisir un nouveau mot de passe."
      />
      <ForgotPasswordForm />
    </>
  );
}
