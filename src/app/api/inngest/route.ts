import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { functions } from "@/inngest/functions";

/**
 * Point d'entrée d'Inngest (enregistrement des fonctions et exécution des étapes).
 * Route publique (hors du garde d'accès de `proxy.ts`) : en production, le SDK vérifie la
 * signature de chaque requête avec INNGEST_SIGNING_KEY ; en local, INNGEST_DEV=1 et le serveur
 * `pnpm inngest:dev`.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST, PUT } = serve({ client: inngest, functions });
