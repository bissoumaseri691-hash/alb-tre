import type { NextRequest } from "next/server";
import { getDb } from "@/db";
import { findAccessibleLead, requirePermission } from "@/lib/dashboard/context";
import { exportContactData, exportFileName } from "@/lib/rgpd";

/**
 * Export RGPD (droit d'accès et portabilité) : toutes les données du contact de cette demande,
 * en fichier JSON téléchargé. Propriétaire uniquement (`contacts:rgpd`) : un employé est renvoyé
 * au pipeline. Jamais mis en cache.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<"/leads/[id]/export">) {
  const user = await requirePermission("contacts:rgpd");
  const { id } = await ctx.params;
  const db = getDb();
  const lead = await findAccessibleLead(db, user, id);
  const now = new Date();
  const data = lead ? await exportContactData(db, lead.contactId, now) : null;
  if (!lead || !data) {
    return new Response("Demande introuvable.", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exportFileName(lead.contactId, now)}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
