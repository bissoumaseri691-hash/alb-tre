import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { quotes } from "@/db/schema";
import { can } from "@/lib/auth";
import { isUuid } from "@/lib/crm/utils";
import { findAccessibleLead, requireUser } from "@/lib/dashboard/context";
import { contractPdf } from "@/lib/quotes";

/**
 * PDF du contrat d'entretien d'un devis validé à passages réguliers (contenu figé à la
 * validation). Mêmes accès que le PDF du devis : propriétaire, ou employé assigné à la demande.
 * Jamais mis en cache ; même réponse si le contrat n'existe pas ou n'est pas accessible.
 */
function notFound(): Response {
  return new Response("Contrat introuvable.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" } });
}

export async function GET(_request: NextRequest, ctx: RouteContext<"/devis/[id]/contrat">) {
  const user = await requireUser();
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  const db = getDb();
  const [quote] = await db.select({ leadId: quotes.leadId }).from(quotes).where(eq(quotes.id, id)).limit(1);
  if (!quote) return notFound();
  if (!can(user, "approvals:decide") && !(await findAccessibleLead(db, user, quote.leadId))) return notFound();
  const pdf = await contractPdf(db, id);
  if (!pdf) return notFound();
  return new Response(Buffer.from(pdf.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdf.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
