import { redirect } from "next/navigation";
import { homePathFor } from "@/components/dashboard/navigation";
import { getDashboardContext } from "@/lib/dashboard/context";

/**
 * Porte d'entrée du tableau de bord (après la connexion, ou à l'ouverture de l'adresse du CRM) :
 * le propriétaire arrive sur le pipeline, une assistante sur « Ma journée ».
 */
export default async function HomePage() {
  const ctx = await getDashboardContext();
  redirect(homePathFor(ctx.permissions));
}
