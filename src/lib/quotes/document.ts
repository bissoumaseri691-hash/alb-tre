/**
 * Contenu FIGÉ d'un devis numéroté : tout ce qui est imprimé sur le PDF, enregistré dans
 * `quotes.inputs.document` au moment de la validation (même transaction que le numéro).
 *
 * Le PDF est toujours produit à partir de ce contenu : changer ensuite la fiche Société, la
 * fiche du client ou les réglages ne modifie jamais un devis déjà numéroté (le client reçoit et
 * peut recevoir à nouveau exactement le même document).
 *
 * Mentions (SPEC « Agent 2 », à faire valider par le comptable) : identité et SIRET, numéro et
 * date, durée de validité, détail des prestations, HT, taux et montant de TVA ou mention de
 * franchise, TTC, conditions de paiement, lieu d'intervention, assurance RC pro.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { contacts, leads, quotes, type Quote } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { SERVICES, isServiceKey } from "@/lib/domain";
import { getSetting } from "@/lib/settings";

export const QuoteDocumentSchema = z.object({
  version: z.literal(1),
  numero: z.string(),
  /** Dates civiles (AAAA-MM-JJ) dans le fuseau des réglages. */
  dateEmission: z.string(),
  dateValidite: z.string(),
  validiteJours: z.number().int(),
  societe: z.object({
    nom: z.string(),
    raisonSociale: z.string(),
    formeJuridique: z.string(),
    siret: z.string(),
    rcs: z.string(),
    adresse: z.string(),
    telephone: z.string(),
    email: z.string(),
    siteWeb: z.string(),
    assuranceRcPro: z.string(),
    couleur: z.string(),
  }),
  client: z.object({
    nom: z.string(),
    societe: z.string().nullable(),
    siret: z.string().nullable(),
    adresseIntervention: z.string().nullable(),
  }),
  prestation: z.string(),
  descriptif: z.string().nullable(),
  lignes: z.array(
    z.object({
      libelle: z.string(),
      quantite: z.number().nullable(),
      prixUnitaireCents: z.number().int().nullable(),
      montantCents: z.number().int(),
    }),
  ),
  totalHtCents: z.number().int(),
  /** Points de base ; null = franchise de TVA. */
  tauxTvaBp: z.number().int().nullable(),
  tvaCents: z.number().int(),
  totalTtcCents: z.number().int(),
  mentionTva: z.string().nullable(),
  creditImpot: z.object({ creditCents: z.number().int(), resteAChargeCents: z.number().int(), mention: z.string() }).nullable(),
  /** Offre de bienvenue sur un passage régulier : prix des passages suivants (absent des anciens devis). */
  passagesSuivants: z.object({ totalHtCents: z.number().int(), totalTtcCents: z.number().int(), mention: z.string() }).nullish(),
  conditionsPaiement: z.string(),
});

export type QuoteDocument = z.infer<typeof QuoteDocumentSchema>;

/** Contenu figé d'un devis ; null s'il n'existe pas (visite, ou devis validé avant la phase 2d). */
export function readQuoteDocument(quote: Pick<Quote, "inputs">): QuoteDocument | null {
  const parsed = QuoteDocumentSchema.safeParse((quote.inputs as { document?: unknown } | null)?.document);
  return parsed.success ? parsed.data : null;
}

/** AAAA-MM-JJ dans le fuseau donné. */
export function civilDate(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("fr-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  return parts.slice(0, 10);
}

/** Ajoute des jours à une date civile AAAA-MM-JJ (calendrier, sans heure ni fuseau). */
export function addDays(civil: string, days: number): string {
  const [y, m, d] = civil.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

const LineSchema = z.object({
  label: z.string(),
  quantity: z.number().nullable().optional(),
  unitPriceCents: z.number().int().nullable().optional(),
  amountCents: z.number().int(),
});

const EngineResultSchema = z.looseObject({
  vatMention: z.string().nullish(),
  taxCredit: z.object({ creditCents: z.number().int(), resteAChargeCents: z.number().int(), mention: z.string() }).nullish(),
  followingPassages: z.object({ totalHtCents: z.number().int(), totalTtcCents: z.number().int(), mention: z.string() }).nullish(),
});

function fullName(c: { firstName: string | null; lastName: string | null }): string {
  return [c.firstName, c.lastName].map((s) => s?.trim()).filter(Boolean).join(" ");
}

/**
 * Construit et enregistre le contenu figé d'un devis numéroté. À appeler DANS la transaction de
 * validation, après l'écriture du numéro et des montants définitifs. Renvoie le document.
 */
export async function freezeQuoteDocument(tx: DbOrTx, quoteId: string, now: Date): Promise<QuoteDocument> {
  const [row] = await tx
    .select({ quote: quotes, lead: leads, contact: contacts })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!row) throw new Error(`Devis introuvable : ${quoteId}`);
  const { quote, lead, contact } = row;
  if (!quote.number || quote.totalHtCents === null || quote.totalTtcCents === null) {
    throw new Error("Seul un devis numéroté et chiffré a un document.");
  }
  const [societe, devis, horaires] = await Promise.all([getSetting(tx, "societe"), getSetting(tx, "devis"), getSetting(tx, "horaires")]);
  const engine = EngineResultSchema.safeParse((quote.inputs as { resultat?: unknown } | null)?.resultat);
  const modified = quote.finalHtCents !== null && quote.computedHtCents !== null && quote.finalHtCents !== quote.computedHtCents;
  const lines = z.array(LineSchema).parse(quote.lines);
  const issued = civilDate(now, horaires.fuseau);
  const address = lead.addressLabel ?? lead.addressRaw ?? ([lead.postcode, lead.city].filter(Boolean).join(" ") || null);

  const document: QuoteDocument = {
    version: 1,
    numero: quote.number,
    dateEmission: issued,
    dateValidite: addDays(issued, devis.validiteJours),
    validiteJours: devis.validiteJours,
    societe: {
      nom: societe.nom,
      raisonSociale: societe.raisonSociale,
      formeJuridique: societe.formeJuridique,
      siret: societe.siret,
      rcs: societe.rcs,
      adresse: societe.adresse,
      telephone: societe.telephone,
      email: societe.email,
      siteWeb: societe.siteWeb,
      assuranceRcPro: societe.assuranceRcPro,
      couleur: societe.couleurPrincipale,
    },
    client: {
      nom: fullName(contact) || "Client",
      societe: contact.type === "pro" ? (contact.companyName?.trim() || null) : null,
      siret: contact.type === "pro" ? (contact.siret?.trim() || null) : null,
      adresseIntervention: address,
    },
    prestation: lead.service && isServiceKey(lead.service) ? SERVICES[lead.service].label : "Prestation",
    descriptif: quote.description,
    lignes: lines.map((l) => ({
      libelle: l.label,
      quantite: l.quantity ?? null,
      prixUnitaireCents: l.unitPriceCents ?? null,
      montantCents: l.amountCents,
    })),
    totalHtCents: quote.totalHtCents,
    tauxTvaBp: quote.vatRateBp,
    tvaCents: quote.vatCents ?? 0,
    totalTtcCents: quote.totalTtcCents,
    mentionTva: quote.vatRateBp === null ? (engine.success && engine.data.vatMention ? engine.data.vatMention : "TVA non applicable, art. 293 B du CGI") : null,
    // Le crédit d'impôt calculé par le moteur ne vaut plus pour un montant modifié à la main.
    creditImpot: !modified && engine.success && engine.data.taxCredit ? engine.data.taxCredit : null,
    // Prix des passages suivants calculé par le moteur : seulement si le montant n'a pas été modifié.
    passagesSuivants: !modified && engine.success && engine.data.followingPassages ? engine.data.followingPassages : null,
    conditionsPaiement: devis.conditionsPaiement,
  };
  const inputs = { ...((quote.inputs as Record<string, unknown>) ?? {}), document };
  await tx.update(quotes).set({ inputs }).where(eq(quotes.id, quote.id));
  return document;
}
