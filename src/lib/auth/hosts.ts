/**
 * Deux adresses pour une seule application : le site public (APP_URL) et le CRM (CRM_URL).
 * Une seule application déployée (les fonctions Inngest ne tournent qu'une fois), mais :
 * - sur l'adresse du CRM : l'accueil ouvre le tableau de bord, les pages du site renvoient vers
 *   le site, rien n'est indexé (robots.txt fermé, en-tête `X-Robots-Tag`) ;
 * - sur toute autre adresse (site, adresses de déploiement Vercel) : connexion et tableau de
 *   bord renvoient vers l'adresse du CRM, chemin et paramètres conservés (liens des
 *   notifications Telegram, retour du lien « mot de passe oublié »…).
 * Pages partagées, servies sur les deux : API (webhooks Meta, Inngest), fichiers du framework,
 * icônes, et les pages publiques reçues par les clients (/completer, /desinscription,
 * /confidentialite), dont les liens sont construits sur APP_URL.
 *
 * Sans CRM_URL (développement, tests, démonstration), rien ne change. Pas d'import
 * `server-only` : utilisé par le proxy.
 */
import { FORGOT_PASSWORD_PATH, HOME_PATH, LOGIN_PATH, LOGOUT_PATH, isPublicPath } from "./paths";

export type HostConfig = { crmHost: string; crmOrigin: string; siteOrigin: string };

/** Configuration à partir des deux adresses ; null si CRM_URL est absente, illisible ou égale au site. */
export function hostConfigFrom(appUrl: string, crmUrl: string | undefined | null): HostConfig | null {
  if (!crmUrl) return null;
  try {
    const crm = new URL(crmUrl);
    const site = new URL(appUrl);
    if (crm.host.toLowerCase() === site.host.toLowerCase()) return null;
    return { crmHost: crm.host.toLowerCase(), crmOrigin: crm.origin, siteOrigin: site.origin };
  } catch {
    return null;
  }
}

/** Pages du site vitrine : jamais servies sur l'adresse du CRM. */
const SITE_PREFIXES = ["/prestations", "/lavage-de-vitres", "/mentions-legales", "/tarifs", "/credit-impot", "/nettoyage-veranda", "/demande"];
const SITE_EXACT = new Set(["/", "/sitemap.xml", "/llms.txt"]);
/** Parcours de connexion : publics pour le proxy, mais propres au CRM. */
const AUTH_PREFIXES = [LOGIN_PATH, LOGOUT_PATH, "/mfa", "/mot-de-passe", FORGOT_PASSWORD_PATH, "/auth"];
/** Toujours servis tels quels, sur les deux adresses. */
const SHARED_PREFIXES = ["/api", "/_next"];

const BASE = "http://chemin.invalid";

function resolve(rawPathname: string): string | null {
  if (!rawPathname.startsWith("/") || rawPathname.startsWith("//")) return null;
  try {
    const p = new URL(rawPathname, BASE).pathname;
    return p.length > 1 ? p.replace(/\/+$/, "") || "/" : p;
  } catch {
    return null;
  }
}

const underPrefix = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

export type PathKind = "site" | "crm" | "shared";

/** Le chemin relève du site, du CRM, ou des deux. Chemin illisible : CRM (la garde d'accès s'y applique). */
export function classifyPath(rawPathname: string): PathKind {
  const path = resolve(rawPathname);
  if (path === null) return "crm";
  if (SITE_EXACT.has(path) || SITE_PREFIXES.some((p) => underPrefix(path, p))) return "site";
  if (SHARED_PREFIXES.some((p) => underPrefix(path, p))) return "shared";
  if (AUTH_PREFIXES.some((p) => underPrefix(path, p))) return "crm";
  return isPublicPath(path) ? "shared" : "crm";
}

export type HostDecision =
  | { action: "redirect"; location: string; status: 307 | 308 }
  | { action: "robots_closed" }
  | { action: "continue"; noindex: boolean };

export const CLOSED_ROBOTS_TXT = "User-agent: *\nDisallow: /\n";

/** Que faire de cette requête selon l'adresse demandée (`host`, avec le port éventuel). */
export function routeByHost(cfg: HostConfig | null, req: { host: string | null; pathname: string; search: string }): HostDecision {
  if (!cfg) return { action: "continue", noindex: false };
  const onCrm = (req.host ?? "").trim().toLowerCase() === cfg.crmHost;
  if (onCrm) {
    if (resolve(req.pathname) === "/robots.txt") return { action: "robots_closed" };
    if (resolve(req.pathname) === "/") return { action: "redirect", location: `${cfg.crmOrigin}${HOME_PATH}`, status: 307 };
    if (classifyPath(req.pathname) === "site") return { action: "redirect", location: `${cfg.siteOrigin}${req.pathname}${req.search}`, status: 308 };
    return { action: "continue", noindex: true };
  }
  if (classifyPath(req.pathname) === "crm") return { action: "redirect", location: `${cfg.crmOrigin}${req.pathname}${req.search}`, status: 308 };
  return { action: "continue", noindex: false };
}
