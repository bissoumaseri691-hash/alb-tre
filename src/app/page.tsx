import { redirect } from "next/navigation";

/**
 * L'accueil renvoie vers le pipeline (point d'entrée du tableau de bord).
 * Sans session, le proxy d'authentification redirige ensuite vers /connexion.
 */
export default function Home(): never {
  redirect("/pipeline");
}
