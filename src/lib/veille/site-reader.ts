/**
 * Lecture du site officiel d'un prospect pour y trouver l'email de contact qu'il PUBLIE
 * lui-même (pages « contact » et « mentions légales » : la loi impose aux éditeurs de site de
 * donner un moyen de les joindre, LCEN art. 6).
 *
 * Tout est fait par le code (aucune IA ici) :
 * - adresses sûres seulement : http(s), nom de domaine public (jamais une adresse IP, localhost
 *   ni un réseau interne), ports standard, redirections suivies à la main et revérifiées ;
 * - robots.txt respecté (règles « User-agent: * ») ; 5 pages au plus par site, 1,5 Mo au plus
 *   par page, délai de 10 s ;
 * - annuaires et réseaux sociaux refusés (on ne prend que le site de l'entreprise) ;
 * - identité vérifiée : le SIREN de la société, ou son nom ET son code postal (ou sa commune),
 *   doivent figurer sur les pages lues ; sinon rien n'est retenu (homonyme possible) ;
 * - adresse choisie : celle du domaine du site (ou une messagerie grand public publiée par
 *   l'entreprise), adresses génériques d'abord (contact@, accueil@…), jamais les adresses
 *   techniques, RGPD, recrutement ou comptabilité.
 */
import { normalizeEmail } from "@/lib/crm/normalize";

export type PageResponse = { status: number; headers: { get(name: string): string | null }; text(): Promise<string> };
export type PageFetch = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string>; redirect: "manual" },
) => Promise<PageResponse>;

/** Client générique et descriptif (aucun nom de société ni adresse de contact). */
export const SITE_READER_USER_AGENT = "crm-veille-b2b/1.0 (lecture des pages contact et mentions legales)";
const TIMEOUT_MS = 10_000;
const MAX_PAGE_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;
export const MAX_PAGES_PER_SITE = 5;

/** Annuaires, plateformes et réseaux : jamais le site de l'entreprise elle-même. */
const BLOCKED_SITES = [
  "pagesjaunes.fr", "societe.com", "pappers.fr", "infogreffe.fr", "data.gouv.fr", "gouv.fr", "verif.com", "manageo.fr",
  "kompass.com", "corporama.com", "score3.fr", "infonet.fr", "lefigaro.fr", "118712.fr", "118218.fr", "justacote.com",
  "mappy.com", "yelp.fr", "yelp.com", "tripadvisor.fr", "tripadvisor.com", "thefork.fr", "lafourchette.com", "doctolib.fr",
  "leboncoin.fr", "facebook.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "tiktok.com", "youtube.com",
  "pinterest.com", "pinterest.fr", "google.com", "google.fr", "goo.gl", "g.page", "bing.com", "wikipedia.org", "seloger.com",
  "bienici.com", "logic-immo.com", "meilleursagents.com", "starofservice.com", "habitatpresto.com", "travaux.com",
  "uber.com", "ubereats.com", "deliveroo.fr", "just-eat.fr", "planity.com", "treatwell.fr", "booking.com", "airbnb.fr",
];

/** Messageries grand public : acceptées si l'entreprise les publie sur son propre site. */
const FREEMAIL_DOMAINS = [
  "gmail.com", "orange.fr", "wanadoo.fr", "free.fr", "sfr.fr", "neuf.fr", "laposte.net", "hotmail.com", "hotmail.fr",
  "outlook.com", "outlook.fr", "live.fr", "live.com", "yahoo.fr", "yahoo.com", "icloud.com", "me.com", "bbox.fr", "aliceadsl.fr",
];

/** Débuts d'adresse à ne jamais utiliser pour de la prospection. */
const EXCLUDED_LOCAL_PARTS =
  /^(no-?reply|ne-?pas-?repondre|donotreply|dpo|rgpd|gdpr|privacy|cnil|donnees|data|webmaster|postmaster|hostmaster|abuse|admin|root|support-technique|recrutement|recrute|jobs?|emploi|candidature|rh|drh|compta|comptabilite|facturation|factures?|invoices?|paiements?|presse|press|newsletter|unsubscribe|desinscription|example|exemple|test|nom|prenom|votre|your|email|mail)([._-]|$)/;

/** Adresses génériques, préférées à une adresse nominative. */
const GENERIC_LOCAL_PARTS =
  /^(contact|contacts|info|infos|information|accueil|bonjour|hello|commercial|commerciale|direction|agence|gestion|syndic|syndics|syndicat|copropriete|coproprietes|secretariat|administratif|admin-?contact|devis|clients?|service-?client|boutique|magasin|cabinet|bureau|office|courrier|reception)([._-]|$)/;

const PAGE_LINK_RE = /contact|mentions|l[ée]gal|legales|a-?propos|qui-sommes|nous-trouver|coordonn|imprint/i;
/** Fichiers et pseudo-domaines confondus avec des emails (« logo@2x.png »). */
const NOT_A_TLD = /^(png|jpe?g|gif|svg|webp|avif|css|js|ico|bmp|tiff?|pdf|mp4|woff2?)$/i;

export function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

/** Même site : même nom de domaine, ou l'un est un sous-domaine de l'autre. */
export function sameSite(a: string, b: string): boolean {
  const x = a.toLowerCase().replace(/^www\./, "");
  const y = b.toLowerCase().replace(/^www\./, "");
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`);
}

export function isBlockedSite(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return BLOCKED_SITES.some((b) => h === b || h.endsWith(`.${b}`)) || /(^|\.)google\.[a-z.]+$/.test(h);
}

/** Adresse publique et sûre à lire, ou null (jamais d'IP, de localhost ni de port exotique). */
export function safeUrl(raw: string, base?: URL): URL | null {
  let url: URL;
  try {
    url = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "80" && url.port !== "443") return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".") || host.includes(":") || host.startsWith("[")) return null;
  if (/^[\d.]+$/.test(host)) return null;
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(host)) return null;
  if (!/\.[a-z]{2,24}$/.test(host)) return null;
  url.hash = "";
  return url;
}

/** Lit une page HTML (redirections suivies à la main, chaque étape revérifiée). */
export async function fetchPage(
  fetch: PageFetch,
  start: URL,
  opts: { sameSiteAs?: string; userAgent?: string } = {},
): Promise<{ url: URL; html: string } | null> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (opts.sameSiteAs && !sameSite(url.hostname, opts.sameSiteAs)) return null;
    if (isBlockedSite(url.hostname)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: PageResponse;
    try {
      res = await fetch(url.toString(), {
        signal: controller.signal,
        redirect: "manual",
        headers: { "user-agent": opts.userAgent ?? SITE_READER_USER_AGENT, accept: "text/html,text/plain;q=0.8", "accept-language": "fr-FR,fr;q=0.9" },
      });
      if (res.status >= 300 && res.status < 400) {
        const next = safeUrl(res.headers.get("location") ?? "", url);
        if (!next) return null;
        url = next;
        continue;
      }
      if (res.status !== 200) return null;
      const type = res.headers.get("content-type") ?? "text/html";
      if (!/text\/(html|plain)|application\/xhtml/i.test(type)) return null;
      const length = Number(res.headers.get("content-length") ?? "0");
      if (length > MAX_PAGE_BYTES) return null;
      const html = (await res.text()).slice(0, MAX_PAGE_BYTES);
      return { url, html };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", commat: "@", period: "." };

/** Décode les entités HTML utiles (numériques, courantes, lettres accentuées). */
export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d{1,7});/g, (_, d: string) => safeChar(Number(d)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, h: string) => safeChar(Number.parseInt(h, 16)))
    .replace(/&([a-zA-Z])(acute|grave|circ|uml|cedil|tilde|ring);/g, (_, l: string) => l)
    .replace(/&([a-z]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m);
}

function safeChar(code: number): string {
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}

/** Texte visible d'une page (scripts et styles retirés, entités décodées, espaces réduits). */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/** Liens internes vers les pages contact / mentions légales (au plus `max`), contact d'abord. */
export function contactLinks(html: string, page: URL, max = MAX_PAGES_PER_SITE - 1): URL[] {
  const found: Array<{ url: URL; rank: number }> = [];
  const seen = new Set<string>([page.toString()]);
  for (const m of html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decodeEntities(m[1]).trim();
    const label = htmlToText(m[2]).slice(0, 80);
    if (!PAGE_LINK_RE.test(href) && !PAGE_LINK_RE.test(label)) continue;
    const url = safeUrl(href, page);
    if (!url || !sameSite(url.hostname, page.hostname) || seen.has(url.toString())) continue;
    seen.add(url.toString());
    const rank = /contact|coordonn/i.test(`${href} ${label}`) ? 0 : /mentions|l[ée]gal|imprint/i.test(`${href} ${label}`) ? 1 : 2;
    found.push({ url, rank });
  }
  return found.sort((a, b) => a.rank - b.rank).slice(0, max).map((f) => f.url);
}

/** Emails publiés sur une page : liens mailto et texte (« contact [at] exemple.fr » compris). */
export function extractEmails(html: string): string[] {
  const out = new Set<string>();
  const add = (raw: string) => {
    const candidate = raw.trim().replace(/^mailto:/i, "").split("?")[0];
    const tld = candidate.split(".").pop() ?? "";
    if (NOT_A_TLD.test(tld)) return;
    const email = normalizeEmail(candidate);
    if (email) out.add(email);
  };
  for (const m of html.matchAll(/href\s*=\s*["']mailto:([^"']+)["']/gi)) {
    let value = decodeEntities(m[1]);
    try {
      value = decodeURIComponent(value);
    } catch {
      // Adresse mal encodée : gardée telle quelle.
    }
    for (const part of value.split(/[,;]/)) add(part);
  }
  const text = htmlToText(html).replace(/\s*(\[|\()\s*(at|arobase)\s*(\]|\))\s*/gi, "@").replace(/\s+arobase\s+/gi, "@");
  for (const m of text.matchAll(/[a-z0-9][a-z0-9._%+-]{0,63}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63})*\.[a-z]{2,24}/gi)) add(m[0]);
  return [...out];
}

/** Texte comparable : minuscules, sans accents ni ponctuation. */
export function comparable(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const LEGAL_FORMS = /\b(sas|sasu|sarl|eurl|sa|sci|snc|selarl|selas|scp|scm|sca|gie|earl|societe|ste|ets|etablissements|et cie|cie|groupe|holding)\b/g;

export type Identity = { siren: string | null; name: string | null; /** Autre nom (dénomination d'un commerce connu par son enseigne). */ otherName?: string | null; postcode: string | null; city: string | null };

/**
 * L'entreprise est-elle bien celle du site ? « siren » si son SIREN y figure (mentions légales),
 * « nom » si son nom ET son code postal (ou sa commune) y figurent ; sinon null.
 */
export function identityProof(pagesText: string, who: Identity): "siren" | "nom" | null {
  if (who.siren && /^\d{9}$/.test(who.siren)) {
    // SIREN seul, ou en tête d'un SIRET (5 chiffres de plus), espacé ou non.
    const sep = "[\\s.\\u00a0]?";
    const re = new RegExp(`(^|\\D)${who.siren.split("").join(sep)}(?:${sep}\\d{3}${sep}\\d{2})?(\\D|$)`);
    if (re.test(pagesText)) return "siren";
  }
  const text = ` ${comparable(pagesText)} `;
  const named = [who.name, who.otherName].some((n) => {
    const name = n ? comparable(n).replace(LEGAL_FORMS, " ").replace(/\s+/g, " ").trim() : "";
    return name.length >= 4 && text.includes(` ${name} `);
  });
  if (!named) return null;
  const place =
    (who.postcode && /^\d{5}$/.test(who.postcode) && pagesText.includes(who.postcode)) ||
    (who.city && comparable(who.city).length >= 3 && text.includes(` ${comparable(who.city)} `));
  return place ? "nom" : null;
}

/** Adresse retenue parmi celles du site : domaine du site ou messagerie grand public, générique d'abord. */
export function pickEmail(emails: readonly string[], siteHost: string): string | null {
  const ranked = emails
    .map((email) => {
      const [local, domain] = email.split("@");
      if (!local || !domain || EXCLUDED_LOCAL_PARTS.test(local)) return null;
      const own = sameSite(domain, siteHost);
      const freemail = FREEMAIL_DOMAINS.includes(domain);
      if (!own && !freemail) return null;
      const rank = (own ? 0 : 2) + (GENERIC_LOCAL_PARTS.test(local) ? 0 : 1);
      return { email, rank };
    })
    .filter((x): x is { email: string; rank: number } => x !== null)
    .sort((a, b) => a.rank - b.rank);
  return ranked[0]?.email ?? null;
}

/** Règles « Disallow » du groupe « User-agent: * » d'un robots.txt. */
export function robotsDisallows(robotsTxt: string): string[] {
  const rules: string[] = [];
  let inStar = false;
  let groupHasRules = false;
  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [field, ...rest] = line.split(":");
    const key = field.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      if (groupHasRules) {
        inStar = false;
        groupHasRules = false;
      }
      if (value === "*") inStar = true;
    } else if (key === "disallow" || key === "allow") {
      groupHasRules = true;
      if (inStar && key === "disallow" && value) rules.push(value);
    }
  }
  return rules;
}

export function robotsAllows(disallows: readonly string[], path: string): boolean {
  return !disallows.some((rule) => {
    const prefix = rule.replace(/\*.*$/, "").replace(/\$$/, "");
    return prefix === "/" || (prefix.length > 0 && path.startsWith(prefix));
  });
}

export type SiteReading =
  | { status: "trouve"; site: string; email: string; sourceUrl: string; proof: "siren" | "nom" }
  | { status: "site_refuse" | "site_illisible" | "robots" | "identite_non_verifiee" | "sans_email"; site: string | null };

/**
 * Lit le site candidat : page d'accueil, puis pages contact et mentions légales ; vérifie
 * l'identité de l'entreprise et retient l'email publié.
 */
export async function readCompanySite(fetch: PageFetch, candidate: string, who: Identity): Promise<SiteReading> {
  const start = safeUrl(candidate.startsWith("http") ? candidate : `https://${candidate}`);
  if (!start || isBlockedSite(start.hostname)) return { status: "site_refuse", site: start ? hostOf(start) : null };
  const home = await fetchPage(fetch, new URL("/", start));
  if (!home) return { status: "site_illisible", site: hostOf(start) };
  const site = hostOf(home.url);

  let disallows: string[] = [];
  const robots = await fetchPage(fetch, new URL("/robots.txt", home.url), { sameSiteAs: home.url.hostname });
  if (robots) disallows = robotsDisallows(robots.html);
  if (!robotsAllows(disallows, "/")) return { status: "robots", site };

  const pages: Array<{ url: URL; html: string }> = [home];
  const links = contactLinks(home.html, home.url);
  for (const fallback of ["/contact", "/mentions-legales"]) {
    if (links.length < MAX_PAGES_PER_SITE - 1 && !links.some((l) => l.pathname.toLowerCase().includes(fallback.slice(1, 8)))) {
      links.push(new URL(fallback, home.url));
    }
  }
  for (const link of links.slice(0, MAX_PAGES_PER_SITE - 1)) {
    if (!robotsAllows(disallows, link.pathname)) continue;
    const page = await fetchPage(fetch, link, { sameSiteAs: home.url.hostname });
    if (page) pages.push(page);
  }

  const proof = identityProof(pages.map((p) => htmlToText(p.html)).join("\n"), who);
  if (!proof) return { status: "identite_non_verifiee", site };
  // Toutes les adresses du site, puis la meilleure ; la page où elle figure sert de preuve.
  const found = pages.map((p) => ({ url: p.url, emails: extractEmails(p.html) }));
  const email = pickEmail([...new Set(found.flatMap((f) => f.emails))], home.url.hostname);
  if (!email) return { status: "sans_email", site };
  const source = found.find((f) => f.emails.includes(email))?.url ?? home.url;
  return { status: "trouve", site, email, sourceUrl: source.toString(), proof };
}
