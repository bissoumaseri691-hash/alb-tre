import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { evaluateAccess } from "@/lib/auth/access";
import { firstParam, mfaPath, sanitizeNextPath } from "@/lib/auth/paths";
import { getMfaPageState } from "@/lib/auth/session";
import { PageTitle } from "../_components/ui";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Connexion" };

const NOTICES: Record<string, string> = {
  lien: "Ce lien est invalide ou a expiré. Connectez-vous ou demandez un nouveau lien.",
  deconnecte: "Vous êtes déconnecté.",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const suivant = sanitizeNextPath(firstParam(params.suivant));

  // Déjà connecté : on poursuit le parcours (double facteur si nécessaire).
  const { user, hasVerifiedTotp } = await getMfaPageState();
  if (user) {
    const decision = evaluateAccess(user, { suivant });
    redirect(decision.kind === "mfa" ? mfaPath(hasVerifiedTotp, suivant) : suivant);
  }

  const code = firstParam(params.erreur) ?? firstParam(params.info);
  const notice = code ? (NOTICES[code] ?? null) : null;

  return (
    <>
      <PageTitle title="Connexion" description="Accès réservé à l'équipe." />
      <LoginForm suivant={suivant} notice={notice} />
    </>
  );
}
