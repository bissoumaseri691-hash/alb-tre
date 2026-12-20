/**
 * « Mode appel » de la fiche d'une demande : tout ce que la personne qui rappelle doit avoir sous
 * les yeux (demande du dirigeant, 8 décembre 2026, pour les assistantes à distance).
 *
 * - le prix à annoncer : calculé à l'instant par le moteur de prix, avec la grille en vigueur et
 *   l'offre de bienvenue si elle vaut pour cette demande. Aucun montant ne vient d'ailleurs ;
 * - les créneaux des prochains jours, lus dans l'agenda de l'équipe (demi-journées libres, et
 *   jours où un passage est déjà prévu dans la même commune) ;
 * - les données qui remplissent le script (`src/content/call-script.ts`).
 * Lecture seule : l'appel se note avec les actions existantes de la fiche (note, rendez-vous, statut).
 * La base est reçue en paramètre ; les fonctions de calcul sont pures (testées).
 */
import type { DbOrTx } from "@/db/types";
import { addDays, listAgenda, localDateKey, parseSlot, startOfLocalDay } from "@/lib/agenda";
import { can } from "@/lib/auth/roles";
import type { CurrentUser } from "@/lib/auth/types";
import type { CallScriptVars } from "@/content/call-script";
import { FORMULAS_COPY } from "@/content/site";
import {
  WINDOW_FREQUENCY_LABELS,
  WINDOW_ITEMS,
  WINDOW_PLACE_SERVICE,
  WINDOW_VERANDA_M2,
  type WindowDetails,
  type WindowExtra,
  type WindowFrequency,
  type WindowHeight,
  type WindowItem,
  type WindowLastCleaned,
  type WindowPlace,
  type WindowSides,
  type WindowVeranda,
} from "@/lib/domain";
import { readWindowDetails, readWindowHints, type WindowHints } from "@/lib/domain/window-details";
import {
  formatEuros,
  formatPercent,
  loadPricingConfig,
  loadWelcomeOffer,
  loadWindowGrid,
  priceWindows,
  windowPricingInput,
  type PricingConfig,
  type StoredWindowGrid,
  type WindowPricingInput,
} from "@/lib/pricing";
import { getSetting } from "@/lib/settings";
import { formulaDiscountScope, siteFormulas } from "@/lib/site/formulas";
import { siteTaxCredit } from "@/lib/site/offers";
import { euros } from "@/lib/site/prices";
import type { LeadView } from "./lead";

// ---------------------------------------------------------------------------
// Prix à annoncer
// ---------------------------------------------------------------------------

export type CallPrice =
  | {
      kind: "prix";
      /** Prix du passage, tel qu'on le dit (« 162 € »). */
      total: string;
      /** Prix sans l'offre de bienvenue, quand elle s'applique ; sinon null. */
      withoutOffer: string | null;
      /** Prix d'un passage suivant (formule régulière dont le 1er passage a un autre prix) ; sinon null. */
      following: string | null;
      /** Reste à charge après le crédit d'impôt (moteur de prix), quand la demande y ouvre droit ; sinon null. */
      afterTaxCredit: string | null;
      /** Franchise de TVA : rien à ajouter au prix annoncé. */
      vatFree: boolean;
      /** TVA facturée : le prix annoncé est TTC. */
      taxLabel: string | null;
      lines: Array<{ label: string; amount: string }>;
      /** Hypothèses du calcul, à vérifier pendant l'appel. */
      assumptions: string[];
    }
  | { kind: "visite"; reasons: string[]; assumptions: string[] }
  /** Prestation que le moteur ne chiffre pas : aucun prix à annoncer. */
  | { kind: "hors_moteur" };

/** Prix à annoncer pour cette entrée (moteur de prix, grille et réglages en vigueur). */
export function callPrice(input: WindowPricingInput | null, stored: StoredWindowGrid | null, config: PricingConfig): CallPrice {
  if (!input) return { kind: "hors_moteur" };
  const result = priceWindows(input, stored, config);
  if (result.kind === "visite") return { kind: "visite", reasons: result.reasons.map((r) => r.detail), assumptions: result.assumptions };
  let withoutOffer: string | null = null;
  if (result.lines.some((l) => l.code === "bienvenue")) {
    const plain = priceWindows({ ...input, welcomeOffer: null, assumptions: [] }, stored, config);
    if (plain.kind === "devis" && plain.totalTtcCents > result.totalTtcCents) withoutOffer = euros(plain.totalTtcCents);
  }
  return {
    kind: "prix",
    total: euros(result.totalTtcCents),
    withoutOffer,
    following: result.followingPassages ? euros(result.followingPassages.totalTtcCents) : null,
    afterTaxCredit: result.taxCredit ? euros(result.taxCredit.resteAChargeCents) : null,
    vatFree: result.vatRateBp === null,
    taxLabel: result.vatRateBp === null ? null : "TTC",
    lines: result.lines.map((l) => ({ label: l.label, amount: formatEuros(l.amountCents) })),
    assumptions: result.assumptions,
  };
}

// ---------------------------------------------------------------------------
// Créneaux à proposer
// ---------------------------------------------------------------------------

export type CallSlot = {
  /** « AAAA-MM-JJ ». */
  date: string;
  half: "matin" | "apres_midi";
  /** « samedi 12 décembre ». */
  dayLabel: string;
  /** Heures proposées par défaut pour le rendez-vous (« 09:00 », « 12:00 »). */
  start: string;
  end: string;
  /** Rendez-vous et interventions de l'équipe qui chevauchent la demi-journée. */
  busy: number;
  /** Un passage est déjà prévu ce jour-là dans la même commune (tournée à regrouper). */
  sameArea: boolean;
};

const HALF_DAYS = [
  { half: "matin", start: "09:00", end: "12:00" },
  { half: "apres_midi", start: "14:00", end: "17:00" },
] as const;

const DAY_FORMAT = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** Jour de la semaine d'une date du calendrier (0 = dimanche). */
function weekdayOf(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

/**
 * Premier jour à proposer : demain (jamais le jour même : on ne promet pas un passage dans
 * l'heure), ou la date des premières interventions (réglage du site) si elle est plus tard.
 */
export function firstSlotDay(today: string, notBefore?: string | null): string {
  const tomorrow = addDays(today, 1);
  return notBefore && notBefore > tomorrow ? notBefore : tomorrow;
}

/**
 * Demi-journées de `days` jours à partir du premier jour à proposer (`firstSlotDay`). Samedi et
 * dimanche seulement si les interventions du week-end sont annoncées (réglage du site).
 */
export function callSlots(p: {
  today: string;
  days: number;
  weekend: boolean;
  timeZone: string;
  commune: string | null;
  items: ReadonlyArray<{ startsAt: Date; endsAt: Date; place: string | null }>;
  /** Date des premières interventions (AAAA-MM-JJ) : aucun créneau avant. */
  notBefore?: string | null;
}): CallSlot[] {
  const commune = p.commune ? fold(p.commune) : "";
  const out: CallSlot[] = [];
  const first = firstSlotDay(p.today, p.notBefore);
  for (let i = 0; i < p.days; i += 1) {
    const date = addDays(first, i);
    const weekday = weekdayOf(date);
    if (!p.weekend && (weekday === 0 || weekday === 6)) continue;
    const dayStart = startOfLocalDay(date, p.timeZone);
    const dayEnd = startOfLocalDay(addDays(date, 1), p.timeZone);
    const sameArea =
      commune !== "" && p.items.some((it) => it.startsAt < dayEnd && it.endsAt > dayStart && it.place !== null && fold(it.place).includes(commune));
    for (const h of HALF_DAYS) {
      const slot = parseSlot({ date, start: h.start, end: h.end }, p.timeZone);
      if ("error" in slot) continue;
      out.push({
        date,
        half: h.half,
        dayLabel: DAY_FORMAT.format(new Date(`${date}T00:00:00Z`)),
        start: h.start,
        end: h.end,
        busy: p.items.filter((it) => it.startsAt < slot.endsAt && it.endsAt > slot.startsAt).length,
        sameArea,
      });
    }
  }
  return out;
}

/** Deux créneaux libres à proposer : d'abord les jours déjà prévus dans la commune, puis les plus proches ; deux jours différents si possible. */
export function suggestCallSlots(slots: readonly CallSlot[]): CallSlot[] {
  const free = slots.filter((s) => s.busy === 0);
  const ordered = [...free.filter((s) => s.sameArea), ...free.filter((s) => !s.sameArea)];
  const first = ordered[0];
  if (!first) return [];
  const second = ordered.find((s) => s.date !== first.date) ?? ordered[1];
  return second ? [first, second] : [first];
}

/** « samedi 12 décembre, le matin ». */
export function spokenSlot(slot: Pick<CallSlot, "dayLabel" | "half">): string {
  return `${slot.dayLabel}, ${slot.half === "matin" ? "le matin" : "l'après-midi"}`;
}

// ---------------------------------------------------------------------------
// Relecture de la demande
// ---------------------------------------------------------------------------

/**
 * Questions de l'étape « La demande » : la personne a déjà rempli un formulaire détaillé, on ne
 * lui redemande que ce qui n'y est pas (demande du dirigeant, 17 décembre 2026).
 */
export type CallQuestionId = "nombre" | "detail" | "cotes" | "hauteur" | "veranda" | "etat" | "rythme";

const PLACE_RECAP: Record<WindowPlace, string> = {
  maison: "une maison",
  appartement: "un appartement",
  commerce: "un commerce ou des bureaux",
  copropriete: "une copropriété",
};
const HEIGHT_RECAP: Record<WindowHeight, string> = { plain_pied: "de plain-pied", un_etage: "avec un étage", plusieurs_etages: "de deux étages ou plus" };
const ITEM_NOUNS: Record<WindowItem, readonly [string, string]> = {
  fenetres: ["fenêtre", "fenêtres"],
  portesFenetres: ["porte-fenêtre", "portes-fenêtres"],
  baies: ["baie vitrée", "baies vitrées"],
  fenetresToit: ["fenêtre de toit", "fenêtres de toit"],
  vitrines: ["vitrine", "vitrines"],
  portesVitrees: ["porte vitrée", "portes vitrées"],
  entrees: ["hall d'entrée", "halls d'entrée"],
};
const EXTRA_RECAP: Record<Exclude<WindowExtra, "veranda">, string> = {
  petitsCarreaux: "des fenêtres à petits carreaux",
  encadrements: "des rails très encrassés",
  finDeChantier: "un nettoyage après travaux",
};
const VERANDA_RECAP: Record<WindowVeranda, string> = {
  parois: "une véranda, sans le toit",
  toit: `une véranda, toit compris, jusqu'à ${WINDOW_VERANDA_M2.toit} m²`,
  toit_grande: `une véranda, toit compris, de plus de ${WINDOW_VERANDA_M2.toit} m²`,
};
const SIDES_RECAP: Record<WindowSides, string> = {
  les_deux: "à laver à l'intérieur et à l'extérieur",
  exterieur: "à laver à l'extérieur seulement",
  interieur: "à laver à l'intérieur seulement",
};
const FREQUENCY_RECAP: Record<WindowFrequency, string> = {
  une_fois: "un seul passage",
  mensuel: "un passage tous les mois",
  trimestriel: "un passage tous les trois mois",
  semestriel: "deux passages par an",
};
const LAST_CLEANED_RECAP: Record<WindowLastCleaned, string> = {
  moins_6_mois: "le dernier lavage date de moins de six mois",
  plus_6_mois: "le dernier lavage date de six mois à un an",
  plus_1_an: "le dernier lavage date de plus d'un an",
};

/** « a », « a et b », « a, b et c ». */
function joinFr(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} et ${items[items.length - 1]}`;
}

export type CallRecap = {
  /** La demande dite en une ou deux phrases (« une maison de plain-pied, avec 8 fenêtres… ») ; null si elle ne dit rien. */
  text: string | null;
  /** Ce qui manque pour le prix : seules questions à poser. */
  missing: CallQuestionId[];
};

/** Relecture de ce que la personne a rempli, et liste de ce qui reste à lui demander. */
export function windowRecap(p: { details: WindowDetails | null; hints: WindowHints; quantity: number | null; soilingKnown: boolean }): CallRecap {
  const d = p.details;
  const place = d?.lieu ?? p.hints.lieu ?? null;
  const frequency = d?.frequence ?? p.hints.frequence ?? null;
  const counted = d
    ? WINDOW_ITEMS.flatMap((item) => {
        const n = d.quantites[item] ?? 0;
        return n > 0 ? [`${n} ${ITEM_NOUNS[item][n > 1 ? 1 : 0]}`] : [];
      })
    : [];
  const total = counted.length === 0 && p.quantity !== null && p.quantity > 0 ? p.quantity : null;
  const things = counted.length > 0 ? joinFr(counted) : total !== null ? `environ ${total} vitre${total > 1 ? "s" : ""}` : null;
  const options = d?.options ?? [];
  // La véranda en dernier : « une véranda, sans le toit » ne doit pas se lire comme « sans » le reste.
  const extras = [
    ...options.flatMap((o) => (o === "veranda" ? [] : [EXTRA_RECAP[o]])),
    ...(options.includes("veranda") ? [d?.veranda ? VERANDA_RECAP[d.veranda] : "une véranda"] : []),
  ];

  const what: string[] = [];
  if (place) what.push(`${PLACE_RECAP[place]}${d?.hauteur && place !== "appartement" ? ` ${HEIGHT_RECAP[d.hauteur]}` : ""}`);
  if (things) what.push(what.length > 0 ? `avec ${things}` : things);
  if (extras.length > 0) what.push(things ? `plus ${joinFr(extras)}` : what.length > 0 ? `avec ${joinFr(extras)}` : joinFr(extras));
  const how = [d?.cotes ? SIDES_RECAP[d.cotes] : null, frequency ? FREQUENCY_RECAP[frequency] : null, d?.dernierNettoyage ? LAST_CLEANED_RECAP[d.dernierNettoyage] : null].filter(
    (v): v is string => v !== null,
  );
  const sentences = [what.join(", "), joinFr(how)].filter((v) => v !== "");
  const text = sentences.length > 0 ? sentences.map((v, i) => (i === 0 ? v : v.charAt(0).toUpperCase() + v.slice(1))).join(". ") : null;

  const missing: CallQuestionId[] = [];
  if (!things && !options.includes("veranda")) missing.push("nombre");
  if (total !== null) missing.push("detail");
  if (!d?.cotes) missing.push("cotes");
  if (place !== "appartement" && !d?.hauteur) missing.push("hauteur");
  if (options.includes("veranda") && !d?.veranda) missing.push("veranda");
  if (!d?.dernierNettoyage && !p.soilingKnown) missing.push("etat");
  if (!frequency) missing.push("rythme");
  return { text, missing };
}

// ---------------------------------------------------------------------------
// Données du script
// ---------------------------------------------------------------------------

const PLACE_PHRASES: Record<WindowPlace, string> = {
  maison: "votre maison",
  appartement: "votre appartement",
  commerce: "votre commerce ou vos bureaux",
  copropriete: "votre copropriété",
};

export type CallFacts = {
  /** La demande relue à la personne (`windowRecap`) ; null si le formulaire ne dit rien. */
  recap: string | null;
  /** Prénom de la personne qui appelle (compte connecté). */
  assistant: string | null;
  company: string;
  companyPhone: string | null;
  firstName: string | null;
  lastName: string | null;
  commune: string | null;
  place: WindowPlace | null;
  /** Minimum de facturation applicable à cette demande (« 90 € »), si la grille est réglée. */
  minimum: string | null;
  /** Plus forte remise de passage régulier (« 15 % ») et sa portée (« dès le 2e passage »). */
  regularDiscount: string | null;
  discountScope: string;
  /** Formule à proposer (« Quatre saisons ») quand la demande porte sur un passage unique ; remise lue dans la grille. */
  formula: { name: string; rhythm: string; discount: string } | null;
  guarantee: boolean;
  weekend: boolean;
  insured: boolean;
  /** Crédit d'impôt actif (réglage `devis` avec son numéro). */
  taxCredit: boolean;
  /** Coopérative qui facture les particuliers (« Unipros »), si le crédit d'impôt passe par elle. */
  cooperative: string | null;
  /** Avance immédiate de l'Urssaf proposée. */
  advance: boolean;
};

/** Variables du script : toujours une valeur pour ce qui est dit sans condition. */
export function callVars(facts: CallFacts, price: CallPrice, suggested: readonly CallSlot[], appointment: string | null): CallScriptVars {
  const fullName = [facts.firstName, facts.lastName].map((s) => s?.trim()).filter(Boolean).join(" ");
  const priced = price.kind === "prix" ? price : null;
  const priceSpoken = priced ? `${priced.total}${priced.taxLabel ? ` ${priced.taxLabel}` : ""}` : null;
  return {
    assistant: facts.assistant?.trim() || "[votre prénom]",
    societe: facts.company,
    // « d'Albâtre », « de Dupont Vitres » : élision devant une voyelle ou un h.
    deSociete: /^[aeiouyhàâäéèêëîïôöùûü]/i.test(facts.company.trim()) ? `d'${facts.company.trim()}` : `de ${facts.company.trim()}`,
    telephoneSociete: facts.companyPhone,
    client: fullName || null,
    prenom: facts.firstName?.trim() || fullName || "",
    commune: facts.commune,
    lieu: facts.place ? PLACE_PHRASES[facts.place] : "vos vitres",
    recapitulatif: facts.recap,
    prix: priceSpoken,
    prixSansOffre: priced?.withoutOffer ?? null,
    prixSuivants: priced?.following ? `${priced.following}${priced.taxLabel ? ` ${priced.taxLabel}` : ""}` : null,
    prixMention: priceSpoken ? `${priceSpoken}${priced?.vatFree ? ", sans TVA à ajouter" : ""}` : null,
    sansTva: priced?.vatFree ? "oui" : null,
    garantie: facts.guarantee ? "oui" : null,
    minimum: facts.minimum,
    remiseReguliere: facts.regularDiscount,
    porteeRemise: facts.discountScope,
    formule: facts.formula?.name ?? null,
    formuleRythme: facts.formula?.rhythm ?? null,
    formuleRemise: facts.formula?.discount ?? null,
    weekend: facts.weekend ? "oui" : null,
    assurance: facts.insured ? "oui" : null,
    creditImpot: facts.taxCredit ? "oui" : null,
    // Crédit d'impôt : seulement si le moteur l'applique à cette demande (logement d'un particulier).
    resteACharge: priced?.afterTaxCredit ?? null,
    resteAvance: priced?.afterTaxCredit && facts.advance ? "oui" : null,
    cooperative: facts.taxCredit ? facts.cooperative : null,
    avanceImmediate: facts.taxCredit && facts.advance ? "oui" : null,
    creneaux: suggested.length > 0 ? suggested.map(spokenSlot).join(" ou ") : null,
    rendezVous: appointment,
  };
}

// ---------------------------------------------------------------------------
// Chargement
// ---------------------------------------------------------------------------

export type CallSheet = {
  price: CallPrice;
  slots: CallSlot[];
  suggested: CallSlot[];
  facts: CallFacts;
  /** Fréquence demandée (« Tous les 3 mois »), si elle est connue. */
  frequencyLabel: string | null;
  /** Questions à poser : seulement ce que la demande ne dit pas. */
  missing: CallQuestionId[];
};

const SLOT_DAYS = 7;

/** Feuille d'appel d'une demande déjà chargée pour un utilisateur vérifié (`loadLeadView`). */
export async function loadCallSheet(db: DbOrTx, user: Pick<CurrentUser, "id" | "role" | "fullName">, view: LeadView, now: Date): Promise<CallSheet> {
  const { lead, contact } = view;
  const [societe, contrat, site, horaires, devis] = await Promise.all([
    getSetting(db, "societe"),
    getSetting(db, "contrat"),
    getSetting(db, "site"),
    getSetting(db, "horaires"),
    getSetting(db, "devis"),
  ]);

  const input = windowPricingInput(lead, contact.type);
  let price: CallPrice = { kind: "hors_moteur" };
  let stored: StoredWindowGrid | null = null;
  if (input) {
    const [grid, config, welcomeOffer] = await Promise.all([
      loadWindowGrid(db, input.service),
      loadPricingConfig(db),
      loadWelcomeOffer(db, { leadId: lead.id, contactId: contact.id, receivedAt: lead.receivedAt, place: input.details.lieu }),
    ]);
    stored = grid;
    price = callPrice({ ...input, welcomeOffer }, grid, config);
  }

  const today = localDateKey(now, horaires.fuseau);
  // Aucun créneau avant la date des premières interventions (Réglages > Site).
  const firstDay = firstSlotDay(today, site.debutInterventions);
  const items = can(user, "agenda:manage")
    ? await listAgenda(db, user, { from: startOfLocalDay(firstDay, horaires.fuseau), to: startOfLocalDay(addDays(firstDay, SLOT_DAYS), horaires.fuseau) })
    : [];
  const slots = callSlots({ today, days: SLOT_DAYS, weekend: site.interventionWeekend, timeZone: horaires.fuseau, commune: lead.city, items, notBefore: site.debutInterventions });

  const frequency = input?.details.frequence ?? null;
  const oneOff = frequency === null || frequency === "une_fois";
  const minimumCents = stored ? (oneOff && stored.grid.minimumPonctuelCents != null ? stored.grid.minimumPonctuelCents : stored.minimumCents) : null;
  const formulas = siteFormulas(stored?.grid.frequenceRemiseBp, stored?.grid.remiseDesLe2ePassage === true);
  const best = formulas.reduce((max, f) => Math.max(max, f.discountBp), 0);
  const quarterly = formulas.find((f) => f.frequency === FORMULAS_COPY.highlighted);
  const taxCredit = siteTaxCredit(devis);
  // Détail du formulaire, s'il correspond toujours à la prestation (elle a pu être corrigée à la main).
  const declared = readWindowDetails(lead.options);
  const recap = windowRecap({
    details: declared && lead.service !== null && WINDOW_PLACE_SERVICE[declared.lieu] === lead.service ? declared : null,
    hints: readWindowHints(lead.options),
    quantity: lead.quantity,
    soilingKnown: lead.soilingLevel !== null,
  });

  return {
    price,
    slots,
    suggested: suggestCallSlots(slots),
    frequencyLabel: frequency ? WINDOW_FREQUENCY_LABELS[frequency] : null,
    missing: recap.missing,
    facts: {
      recap: recap.text,
      assistant: user.fullName?.trim().split(/\s+/)[0] ?? null,
      company: societe.nom,
      companyPhone: societe.telephone.trim() || null,
      firstName: contact.anonymizedAt ? null : contact.firstName,
      lastName: contact.anonymizedAt ? null : contact.lastName,
      commune: lead.city,
      place: input?.details.lieu ?? null,
      minimum: minimumCents !== null && minimumCents > 0 ? euros(minimumCents) : null,
      regularDiscount: best > 0 ? formatPercent(best) : null,
      discountScope: formulaDiscountScope(formulas),
      formula: oneOff && quarterly ? { name: FORMULAS_COPY.items[quarterly.frequency].name, rhythm: FORMULAS_COPY.items[quarterly.frequency].rhythm, discount: formatPercent(quarterly.discountBp) } : null,
      guarantee: contrat.garantie.trim() !== "",
      weekend: site.interventionWeekend,
      insured: societe.assuranceRcPro.trim() !== "",
      taxCredit: taxCredit !== null,
      cooperative: taxCredit?.cooperative ?? null,
      advance: taxCredit?.advance ?? false,
    },
  };
}
