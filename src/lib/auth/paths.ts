/**
 * Chemins de l'authentification et règles d'accès « optimistes » du proxy (pures, testées).
 * Le proxy ne fait qu'un contrôle de présence de session ; l'autorisation réelle est
 * faite côté serveur par `requireUser()` / `requireOwner()` (src/lib/auth/session.ts).
 */

export const LOGIN_PATH = "/connexion";
export const LOGOUT_PATH = "/deconnexion";
export const MFA_ENROLL_PATH = "/mfa/enroler";
export const MFA_VERIFY_PATH = "/mfa/verifier";
export const FORGOT_PASSWORD_PATH = "/mot-de-passe-oublie";
export const NEW_PASSWORD_PATH = "/mot-de-passe/nouveau";
export const AUTH_CALLBACK_PATH = "/auth/callback";

/** Destination par défaut après connexion (tableau de bord). */
export const DEFAULT_AFTER_LOGIN = "/pipeline";
/**
 * Porte d'entrée du tableau de bord : renvoie chacun vers SON accueil selon ses droits (le
 * pipeline pour le propriétaire, « Ma journée » pour une assistante). Voir `homePathFor()`.
 */
export const HOME_PATH = "/accueil";
/** Où l'on renvoie un employé qui tente d'ouvrir une page réservée au propriétaire. */
export const OWNER_ONLY_FALLBACK = "/pipeline";

/** Nom du paramètre de retour après connexion (`/connexion?suivant=/leads/123`). */
export const NEXT_PARAM = "suivant";

/**
 * Préfixes publics (comparaison par segment : `/demande` couvre `/demande` et `/demande/…`,
 * mais pas `/demandes`).
 */
const PUBLIC_PREFIXES: readonly string[] = [
  // Site vitrine : pages de prestations, zone et communes, mentions légales.
  "/prestations",
  "/lavage-de-vitres",
  "/mentions-legales",
  "/tarifs",
  "/credit-impot",
  "/nettoyage-veranda",
  "/demande",
  "/completer",
  "/desinscription",
  "/confidentialite",
  LOGIN_PATH,
  // La déconnexion doit rester possible même si la session a déjà expiré.
  LOGOUT_PATH,
  "/mfa",
  "/mot-de-passe",
  FORGOT_PASSWORD_PATH,
  "/auth",
  "/api/webhooks",
  "/api/inngest",
  "/_next",
  "/icons",
];

const PUBLIC_EXACT: ReadonlySet<string> = new Set([
  // Accueil du site vitrine (le tableau de bord commence à /pipeline).
  "/",
  "/favicon.ico",
  "/manifest.webmanifest",
  "/robots.txt",
  "/sitemap.xml",
  // Résumé du site pour les assistants IA.
  "/llms.txt",
]);

/** Icônes générées par Next (`/icon.png`, `/icon1.png`, `/apple-icon.png`, `/icon/…`) et icônes iOS. */
const ICON_PATTERNS: readonly RegExp[] = [
  /^\/(?:apple-)?icon\d*(?:\.(?:png|jpg|jpeg|svg|ico|webp))?$/,
  /^\/(?:apple-)?icon\/[^/]+$/,
  /^\/apple-touch-icon(?:-[\w-]+)?\.png$/,
  // Image de partage de l'accueil (`/opengraph-image-<empreinte>`) : les robots des réseaux
  // sociaux la chargent sans session. Celles des autres pages sont sous des chemins publics.
  /^\/(?:opengraph|twitter)-image(?:-[a-z0-9]+)?$/,
];

function matchesSegmentPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.replace(/\/+$/, "") || "/";
  return pathname;
}

const PATH_BASE = "http://chemin.invalid";

/**
 * Vrai si le chemin est accessible sans session (pages publiques, webhooks, fichiers
 * statiques). Tout le reste exige une session, sinon redirection vers /connexion.
 * Les segments « . » / « .. » (y compris encodés %2e) sont résolus avant comparaison :
 * « /demande/../pipeline » n'est pas public.
 */
export function isPublicPath(rawPathname: string): boolean {
  if (!rawPathname.startsWith("/") || rawPathname.startsWith("//")) return false;
  let resolved: string;
  try {
    resolved = new URL(rawPathname, PATH_BASE).pathname;
  } catch {
    return false;
  }
  const pathname = normalizePathname(resolved);
  if (PUBLIC_EXACT.has(pathname)) return true;
  if (PUBLIC_PREFIXES.some((prefix) => matchesSegmentPrefix(pathname, prefix))) return true;
  return ICON_PATTERNS.some((re) => re.test(pathname));
}

/** Vrai pour `/deconnexion` (barre finale et segments « . » / « .. » résolus). */
export function isLogoutPath(rawPathname: string): boolean {
  if (!rawPathname.startsWith("/") || rawPathname.startsWith("//")) return false;
  try {
    return normalizePathname(new URL(rawPathname, PATH_BASE).pathname) === LOGOUT_PATH;
  } catch {
    return false;
  }
}

/** Pages du parcours de connexion : jamais une destination « suivant » (évite les boucles). */
const NON_RETURNABLE_PREFIXES: readonly string[] = [
  LOGIN_PATH,
  LOGOUT_PATH,
  "/mfa",
  FORGOT_PASSWORD_PATH,
  "/auth",
];

const MAX_NEXT_LENGTH = 2048;
// Caractères de contrôle, espaces (les navigateurs suppriment tabulations et retours à la
// ligne : « /\t/evil.fr » deviendrait « //evil.fr ») et barres obliques inverses.
const FORBIDDEN_CHARS = /[\u0000-\u001F\u007F\s\\]/;
const PARSE_BASE = "http://interne.invalid";

/**
 * Valide le paramètre `suivant` : uniquement un chemin RELATIF du site (protection contre
 * les redirections ouvertes). Toute valeur douteuse renvoie `fallback`.
 */
export function sanitizeNextPath(raw: unknown, fallback: string = DEFAULT_AFTER_LOGIN): string {
  if (typeof raw !== "string") return fallback;
  if (raw.length === 0 || raw.length > MAX_NEXT_LENGTH) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (FORBIDDEN_CHARS.test(raw)) return fallback;

  let url: URL;
  try {
    url = new URL(raw, PARSE_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== PARSE_BASE) return fallback;

  // La normalisation (« /./ », « /../ ») peut faire réapparaître « // » en tête.
  const result = `${url.pathname}${url.search}${url.hash}`;
  if (!result.startsWith("/") || result.startsWith("//")) return fallback;
  if (NON_RETURNABLE_PREFIXES.some((prefix) => matchesSegmentPrefix(normalizePathname(url.pathname), prefix))) {
    return fallback;
  }
  return result;
}

function withNext(path: string, suivant: string | null | undefined): string {
  const target = sanitizeNextPath(suivant);
  if (target === DEFAULT_AFTER_LOGIN) return path;
  return `${path}?${NEXT_PARAM}=${encodeURIComponent(target)}`;
}

/** `/connexion` avec le retour vers la page demandée (si elle est valide). */
export function loginPath(suivant?: string | null): string {
  return withNext(LOGIN_PATH, suivant);
}

/** Page de double facteur adaptée : vérification si un TOTP est déjà configuré, sinon enrôlement. */
export function mfaPath(hasVerifiedTotp: boolean, suivant?: string | null): string {
  return withNext(hasVerifiedTotp ? MFA_VERIFY_PATH : MFA_ENROLL_PATH, suivant);
}

/** Lit un paramètre de recherche Next (`string | string[] | undefined`) en gardant la première valeur. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
