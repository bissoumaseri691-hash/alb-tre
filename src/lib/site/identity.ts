/**
 * Identité publique du site vitrine, construite à partir des réglages en base (`societe`, zone
 * desservie). Fonctions PURES (testées) : le chargement est dans `load.ts`.
 *
 * Rien de propre à l'entreprise n'est écrit ici : nom, téléphone, adresse, ville et rayon
 * d'intervention viennent des réglages ; seuls des libellés neutres servent de repli.
 */
import type { SettingValue } from "@/lib/settings";
import { internationalPhone } from "./seo";

export const COMPANY_NAME_PLACEHOLDER = "[NOM_SOCIETE]";

export type SiteZone = {
  /** Libellé du dépôt (adresse normalisée de la BAN ou commune). */
  depotLabel: string | null;
  depotLat: number;
  depotLng: number;
  radiusKm: number;
};

export type SiteIdentity = {
  name: string;
  /** Vrai tant que le nom n'a pas été défini dans Réglages (page non indexable). */
  placeholderName: boolean;
  legalName: string | null;
  siret: string | null;
  phone: string | null;
  /** Lien `tel:` (chiffres et « + »). */
  phoneHref: string | null;
  /** Lien WhatsApp `https://wa.me/…` (réglage `site.whatsapp`), sinon null. */
  whatsappHref: string | null;
  email: string | null;
  address: ParsedAddress | null;
  /** Ville de référence (dépôt, sinon adresse de la société). */
  city: string | null;
  /** Département de la ville de référence (« Seine-et-Marne »). */
  department: string | null;
  radiusKm: number | null;
  /** Centre de la zone, arrondi à 0,01° (≈ 1 km) : on ne publie pas l'adresse exacte du dépôt. */
  areaCenter: { lat: number; lng: number } | null;
  /** Nom de la zone (réglage `site.nomZone`, « Sud Seine-et-Marne »), sinon null. */
  zoneName: string | null;
  /** Villes principales des secteurs (réglage `site.secteurs`), dans l'ordre : « Melun », « Fontainebleau ». */
  mainCities: string[];
  /** Fiches de la société ailleurs (Google, PagesJaunes, réseaux) : adresses web valides seulement. */
  profiles: Array<{ kind: ProfileKind; label: string; url: string }>;
  /** Lien direct pour laisser un avis Google (réglage `lienAvisGoogle`), sinon null. */
  reviewUrl: string | null;
};

export type ProfileKind = "google" | "pagesjaunes" | "facebook" | "instagram";

const PROFILE_FIELDS: ReadonlyArray<{ kind: ProfileKind; label: string; field: "lienFicheGoogle" | "lienPagesJaunes" | "lienFacebook" | "lienInstagram" }> = [
  { kind: "google", label: "Google", field: "lienFicheGoogle" },
  { kind: "pagesjaunes", label: "PagesJaunes", field: "lienPagesJaunes" },
  { kind: "facebook", label: "Facebook", field: "lienFacebook" },
  { kind: "instagram", label: "Instagram", field: "lienInstagram" },
];

/** Adresse web publiable (http ou https), sinon null. */
export function publicUrl(value: string | null | undefined): string | null {
  const v = filled(value);
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export type ParsedAddress = { street: string | null; postcode: string | null; city: string | null; raw: string };

/** Départements d'Île-de-France et alentours (repli : aucun libellé). */
const DEPARTMENTS: Record<string, string> = {
  "75": "Paris",
  "77": "Seine-et-Marne",
  "78": "Yvelines",
  "91": "Essonne",
  "92": "Hauts-de-Seine",
  "93": "Seine-Saint-Denis",
  "94": "Val-de-Marne",
  "95": "Val-d'Oise",
  "10": "Aube",
  "45": "Loiret",
  "89": "Yonne",
  "60": "Oise",
  "02": "Aisne",
  "51": "Marne",
};

function filled(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return v.length > 0 ? v : null;
}

/** « 2 Rue Paul Doumer 77000 Melun » → rue, code postal, ville. Sans code postal : seulement `raw`. */
export function parseFrenchAddress(value: string | null | undefined): ParsedAddress | null {
  const raw = filled(value)?.replace(/\s+/g, " ") ?? null;
  if (!raw) return null;
  const match = /^(.*?)[,\s]*\b(\d{5})\s+([^,\d][^,]*)$/.exec(raw);
  if (!match) return { street: null, postcode: null, city: null, raw };
  return { street: filled(match[1]), postcode: match[2], city: match[3].trim(), raw };
}

/**
 * Ville et département d'un libellé de dépôt : adresse complète (« … 77000 Melun »),
 * libellé provisoire (« Melun (77) — adresse à préciser ») ou commune seule (« Melun »).
 */
export function parseDepotLabel(label: string | null | undefined): { city: string | null; departmentCode: string | null } {
  const parsed = parseFrenchAddress(label);
  if (!parsed) return { city: null, departmentCode: null };
  if (parsed.postcode) return { city: parsed.city, departmentCode: parsed.postcode.slice(0, 2) };
  const withCode = /^([^()\d]+?)\s*\((\d{2})\)/.exec(parsed.raw);
  if (withCode) return { city: withCode[1].trim(), departmentCode: withCode[2] };
  // Commune seule : un libellé court sans chiffres ni ponctuation de phrase.
  return /^[\p{L}][\p{L}' -]{1,60}$/u.test(parsed.raw) ? { city: parsed.raw, departmentCode: null } : { city: null, departmentCode: null };
}

/** Nom du département d'un code postal français (« 77000 » → « Seine-et-Marne »). */
export function departmentOf(postcode: string | null | undefined): string | null {
  if (!postcode || !/^\d{5}$/.test(postcode)) return null;
  return DEPARTMENTS[postcode.slice(0, 2)] ?? null;
}

/** Lien `tel:` à partir d'un numéro saisi librement ; null s'il n'y a pas assez de chiffres. */
export function phoneHref(phone: string | null | undefined): string | null {
  const v = filled(phone);
  if (!v) return null;
  const digits = v.replace(/[^\d+]/g, "");
  return digits.replace(/\D/g, "").length >= 8 ? `tel:${digits}` : null;
}

/** Message prérempli de la conversation WhatsApp ouverte depuis le site. */
const WHATSAPP_TEXT = "Bonjour, je souhaite un devis pour le lavage de mes vitres.";

/**
 * Lien WhatsApp à partir d'un numéro saisi librement : « 07 12 34 56 78 » (France) ou
 * « +33 7 12 34 56 78 » → `https://wa.me/33712345678` ; null si le numéro est illisible.
 */
export function whatsappHref(number: string | null | undefined): string | null {
  const v = filled(number);
  if (!v) return null;
  const international = v.trim().startsWith("+") || v.trim().startsWith("00");
  let digits = v.replace(/\D/g, "");
  if (international) digits = digits.replace(/^00/, "");
  else if (/^0\d{9}$/.test(digits)) digits = `33${digits.slice(1)}`;
  else return null;
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(WHATSAPP_TEXT)}`;
}

export function buildSiteIdentity(
  societe: SettingValue<"societe">,
  zone: SiteZone | null,
  site: SettingValue<"site"> | null = null,
): SiteIdentity {
  const placeholderName = societe.nom.trim() === COMPANY_NAME_PLACEHOLDER || societe.nom.trim() === "";
  const address = parseFrenchAddress(societe.adresse);
  const depot = parseDepotLabel(zone?.depotLabel);
  const mainCities = [...new Set((site?.secteurs ?? []).map((s) => s.ville.trim()).filter((v) => v.length > 0))];
  // Ville de référence : la première ville des secteurs, sinon celle du dépôt, sinon celle de
  // l'adresse de la société.
  const city = mainCities[0] ?? depot.city ?? address?.city ?? null;
  const firstCommune = site?.secteurs.flatMap((s) => s.communes)[0] ?? null;
  const departmentCode =
    depot.departmentCode ?? (firstCommune ? firstCommune.slice(0, 2) : null) ?? address?.postcode?.slice(0, 2) ?? null;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    name: placeholderName ? "Service de nettoyage" : societe.nom.trim(),
    placeholderName,
    legalName: filled(societe.raisonSociale),
    siret: filled(societe.siret),
    phone: filled(societe.telephone),
    phoneHref: phoneHref(societe.telephone),
    whatsappHref: whatsappHref(site?.whatsapp),
    email: filled(societe.email),
    address,
    city,
    department: departmentCode ? (DEPARTMENTS[departmentCode] ?? null) : null,
    radiusKm: zone && Number.isFinite(zone.radiusKm) && zone.radiusKm > 0 ? Math.round(zone.radiusKm) : null,
    areaCenter: zone ? { lat: round(zone.depotLat), lng: round(zone.depotLng) } : null,
    zoneName: filled(site?.nomZone),
    mainCities,
    profiles: PROFILE_FIELDS.flatMap((p) => {
      const url = publicUrl(societe[p.field]);
      return url ? [{ kind: p.kind, label: p.label, url }] : [];
    }),
    reviewUrl: publicUrl(societe.lienAvisGoogle),
  };
}

/** « Melun et Fontainebleau », sinon la ville de référence, sinon null. */
export function mainCitiesLabel(identity: Pick<SiteIdentity, "mainCities" | "city">): string | null {
  const cities = identity.mainCities;
  if (cities.length === 0) return identity.city;
  if (cities.length === 1) return cities[0];
  return `${cities.slice(0, -1).join(", ")} et ${cities[cities.length - 1]}`;
}

/** « Melun et la Seine-et-Marne », « Melun », ou un libellé neutre. */
export function serviceAreaLabel(identity: Pick<SiteIdentity, "city" | "department">): string {
  if (identity.city && identity.department) return `${identity.city} et en ${identity.department}`;
  return identity.city ?? "votre secteur";
}

// ---------------------------------------------------------------------------
// Données structurées (schema.org)
// ---------------------------------------------------------------------------

type JsonLd = Record<string, unknown>;

/**
 * Fiche « entreprise locale » lue par Google (nom, contact, zone desservie, prestations).
 * Seuls les champs renseignés sont publiés ; l'adresse exacte du dépôt ne l'est jamais
 * (zone = cercle autour d'un centre arrondi).
 */
export function localBusinessJsonLd(
  identity: SiteIdentity,
  siteUrl: string,
  services: ReadonlyArray<{ name: string; url?: string }> = [],
  /** Communes desservies mises en avant (pages de communes). */
  cities: ReadonlyArray<{ name: string; url?: string }> = [],
): JsonLd {
  const base = siteUrl.replace(/\/+$/, "");
  const data: JsonLd = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    "@id": `${base}/#entreprise`,
    name: identity.name,
    url: `${base}/`,
    logo: `${base}/icon/512`,
    image: `${base}/icon/512`,
  };
  if (identity.legalName) data.legalName = identity.legalName;
  // Fiches de la même entreprise ailleurs : aide Google et les assistants à relier les sources.
  if (identity.profiles.length > 0) data.sameAs = identity.profiles.map((p) => p.url);
  if (identity.phone) data.telephone = internationalPhone(identity.phone);
  if (identity.email) data.email = identity.email;
  // Commune seulement, jamais la rue : l'entreprise se déplace chez ses clients et l'adresse du siège
  // (souvent un domicile) ne figure que dans les mentions légales et sur les devis (obligation légale).
  if (identity.address?.postcode) {
    data.address = {
      "@type": "PostalAddress",
      postalCode: identity.address.postcode,
      addressLocality: identity.address.city,
      addressCountry: "FR",
    };
  }
  const areas: JsonLd[] = [];
  if (identity.areaCenter && identity.radiusKm) {
    areas.push({
      "@type": "GeoCircle",
      geoMidpoint: { "@type": "GeoCoordinates", latitude: identity.areaCenter.lat, longitude: identity.areaCenter.lng },
      geoRadius: identity.radiusKm * 1000,
    });
  }
  for (const c of cities) areas.push({ "@type": "City", name: c.name, ...(c.url ? { url: c.url } : {}) });
  if (areas.length === 0 && identity.city) areas.push({ "@type": "City", name: identity.city });
  if (areas.length > 0) data.areaServed = areas.length === 1 ? areas[0] : areas;
  if (services.length > 0) {
    data.hasOfferCatalog = {
      "@type": "OfferCatalog",
      name: "Prestations de nettoyage",
      itemListElement: services.map((s) => ({
        "@type": "Offer",
        itemOffered: { "@type": "Service", name: s.name, ...(s.url ? { url: s.url } : {}) },
      })),
    };
  }
  return data;
}

/**
 * Questions fréquentes d'une page (schema.org FAQPage). Google n'en fait plus de résultat enrichi
 * pour la plupart des sites, mais le balisage reste lu par les moteurs et les assistants : il
 * doit reprendre EXACTEMENT les questions affichées sur la page.
 */
export function faqJsonLd(items: ReadonlyArray<{ question: string; answer: string }>): JsonLd | null {
  if (items.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}

/** La même fiche sans `@context`, à imbriquer (prestataire d'un service, par exemple). */
export function businessEntityJsonLd(identity: SiteIdentity, siteUrl: string): JsonLd {
  const entity = localBusinessJsonLd(identity, siteUrl);
  delete entity["@context"];
  return entity;
}

/**
 * Sérialise des données structurées pour un `<script type="application/ld+json">` sans risque
 * d'injection : `<`, `>` et `&` sont échappés (recommandation de la documentation Next.js), ainsi
 * que les séparateurs de ligne U+2028 / U+2029.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
