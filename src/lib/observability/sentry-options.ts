import type { Breadcrumb, ErrorEvent, Log } from "@sentry/nextjs";
import { scrubBreadcrumb, scrubEvent, scrubLog } from "./scrub";

/**
 * Options communes de `Sentry.init` (navigateur, serveur Node.js, edge).
 *
 * Vérifié dans @sentry/nextjs 11.11 (types installés + doc « Manual Setup ») :
 * - `sendDefaultPii` n'existe plus en v11 ; il est remplacé par `dataCollection`,
 *   qui collecte PAR DÉFAUT utilisateur, cookies, en-têtes, corps HTTP et paramètres
 *   d'URL. On coupe donc explicitement chaque catégorie.
 * - `beforeSend`, `beforeBreadcrumb` et `beforeSendLog` masquent emails, téléphones et
 *   secrets (voir scrub.ts) avant tout envoi.
 * - Pas de traçage de performance (`tracesSampleRate` absent) : les URL et durées de
 *   requêtes n'apportent pas assez pour justifier le risque ; à réévaluer plus tard
 *   avec `beforeSendSpan`.
 * - Pas de Session Replay (enregistrerait l'écran du tableau de bord, donc des données
 *   clients).
 */

export type SentryRuntime = "nodejs" | "edge" | "browser";

export type SentryBaseOptions = {
  dsn: string;
  environment: string;
  enabled: boolean;
  sendClientReports: boolean;
  initialScope: { tags: Record<string, string> };
  dataCollection: {
    userInfo: boolean;
    cookies: boolean;
    httpHeaders: { request: { allow: string[] }; response: boolean };
    httpBodies: [];
    urlQueryParams: boolean;
    graphQL: { document: boolean; variables: boolean };
    genAI: { inputs: boolean; outputs: boolean };
    mcp: { inputs: boolean; outputs: boolean };
    databaseQueryData: boolean;
    queues: boolean;
    stackFrameVariables: boolean;
  };
  beforeSend: (event: ErrorEvent) => ErrorEvent | null;
  beforeBreadcrumb: (breadcrumb: Breadcrumb) => Breadcrumb | null;
  beforeSendLog: (log: Log) => Log | null;
};

/** Nom d'environnement Sentry valide (pas d'espace ni de « / », 64 caractères max). */
function normalizeEnvironment(environment: string): string {
  const cleaned = environment.trim().replace(/[\s/]+/g, "-").slice(0, 64);
  return cleaned.length > 0 && cleaned !== "None" ? cleaned : "inconnu";
}

export function buildSentryOptions(p: { dsn: string; environment: string; runtime: SentryRuntime }): SentryBaseOptions {
  return {
    dsn: p.dsn,
    environment: normalizeEnvironment(p.environment),
    enabled: p.dsn.length > 0,
    // Rapports internes du SDK (événements abandonnés) : inutiles ici.
    sendClientReports: false,
    initialScope: { tags: { runtime: p.runtime } },
    dataCollection: {
      userInfo: false,
      cookies: false,
      // Seuls quelques en-têtes techniques sont conservés (pas d'IP, pas de signature Meta).
      httpHeaders: { request: { allow: ["user-agent", "content-type", "accept-language"] }, response: false },
      // Jamais de corps de requête ni de réponse (formulaires clients, webhooks Meta).
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      // Les prompts et réponses IA contiennent du texte client : jamais envoyés.
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      // Paramètres SQL = données de leads.
      databaseQueryData: false,
      queues: false,
      // Les variables locales des piles peuvent contenir des fiches clients.
      stackFrameVariables: false,
    },
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
    beforeSendLog: (log) => scrubLog(log),
  };
}
