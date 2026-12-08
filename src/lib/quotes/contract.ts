/**
 * Contrat d'entretien des vitres : contenu FIGÉ, établi avec un devis à passages réguliers
 * (mensuel, trimestriel, semestriel) et enregistré dans `quotes.inputs.contrat` dans la même
 * transaction que le devis (`freezeQuoteDocument`). Le PDF est toujours produit à partir de ce
 * contenu : changer ensuite les réglages ne modifie jamais un contrat déjà établi.
 *
 * Les montants viennent du devis figé (moteur de prix ou modification humaine), jamais de l'IA.
 * Le texte des articles est construit ici par du code, à partir des réglages « contrat » : il
 * est figé tel quel. Textes de départ à faire relire par un juriste avant le premier contrat.
 *
 * Particulier : droit de rétractation de 14 jours (contrat à distance ou hors établissement,
 * art. L221-18 du Code de la consommation), case de demande expresse de premier passage avant la
 * fin du délai (art. L221-25), formulaire type en annexe (art. R221-1), médiateur de la
 * consommation (art. L612-1) et information avant la reconduction d'un contrat à durée ferme
 * (art. L215-1). Professionnel : ni rétractation ni médiateur.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { FORMULAS_COPY } from "@/content/site";
import { contacts, leads, quotes } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import type { ContactType, WindowFrequency } from "@/lib/domain";
import { formatEuros } from "@/lib/pricing/money";
import { getSetting, type SettingValue } from "@/lib/settings";
import { QuoteDocumentSchema, type QuoteDocument } from "./document";

/** Rythmes donnant lieu à un contrat (tout sauf « une seule fois »). */
export const CONTRACT_FREQUENCIES = ["mensuel", "trimestriel", "semestriel"] as const;
export type ContractFrequency = (typeof CONTRACT_FREQUENCIES)[number];

export function isContractFrequency(value: unknown): value is ContractFrequency {
  return typeof value === "string" && (CONTRACT_FREQUENCIES as readonly string[]).includes(value);
}

export const PASSAGES_PER_YEAR: Record<ContractFrequency, number> = { mensuel: 12, trimestriel: 4, semestriel: 2 };

/** Délai légal de rétractation d'un particulier (jours). */
export const WITHDRAWAL_DAYS = 14;

const TO_COMPLETE = "[à compléter]";

const MoneySchema = z.object({ htCents: z.number().int(), ttcCents: z.number().int() });

export const ContractDocumentSchema = z.object({
  version: z.literal(1),
  /** Numéro du devis auquel le contrat est attaché (sa référence). */
  reference: z.string(),
  /** Date civile AAAA-MM-JJ (celle du devis). */
  dateEmission: z.string(),
  frequence: z.enum(CONTRACT_FREQUENCIES),
  /** Nom de la formule (« Quatre saisons ») et rythme (« 1 passage tous les 3 mois »). */
  formule: z.string(),
  rythme: z.string(),
  passagesParAn: z.number().int().positive(),
  /** Client particulier : rétractation, case de demande expresse et formulaire en annexe. */
  consommateur: z.boolean(),
  societe: QuoteDocumentSchema.shape.societe,
  client: QuoteDocumentSchema.shape.client,
  prestation: z.string(),
  prix: z.object({
    /** Points de base ; null = franchise de TVA (montants sans « TTC »). */
    tauxTvaBp: z.number().int().nullable(),
    mentionTva: z.string().nullable(),
    parPassage: MoneySchema,
    /** Premier passage à un autre prix (offre de bienvenue) ; null sinon. */
    premierPassage: MoneySchema.nullable(),
    /** Montant estimé des 12 premiers mois, TTC. */
    annuelTtcCents: z.number().int(),
    creditImpot: z.boolean(),
  }),
  articles: z.array(z.object({ titre: z.string(), texte: z.string() })).min(1),
});

export type ContractDocument = z.infer<typeof ContractDocumentSchema>;

/** Contrat figé d'un devis ; null s'il n'y en a pas (passage unique, devis antérieur). */
export function readContractDocument(quote: { inputs: unknown }): ContractDocument | null {
  const parsed = ContractDocumentSchema.safeParse((quote.inputs as { contrat?: unknown } | null)?.contrat);
  return parsed.success ? parsed.data : null;
}

/** Fréquence enregistrée dans l'entrée du moteur de prix (`inputs.entree.details.frequence`). */
export function quoteFrequency(inputs: unknown): WindowFrequency | null {
  const details = (inputs as { entree?: { details?: { frequence?: unknown } } } | null)?.entree?.details;
  const value = details?.frequence;
  return value === "une_fois" || isContractFrequency(value) ? value : null;
}

/** Prix lisible : « 108,00 € TTC (90,00 € HT) », ou « 90,00 € » en franchise de TVA. */
export function contractPrice(money: { htCents: number; ttcCents: number }, tauxTvaBp: number | null): string {
  if (tauxTvaBp === null) return formatEuros(money.ttcCents);
  return `${formatEuros(money.ttcCents)} TTC (${formatEuros(money.htCents)} HT)`;
}

export type ContractBuildInput = {
  quote: QuoteDocument;
  frequency: ContractFrequency;
  clientType: ContactType;
  terms: SettingValue<"contrat">;
};

/** Montants du contrat : prix courant d'un passage, premier passage à part s'il a un autre prix (offre de bienvenue, remise dès le 2e passage). */
function contractPrices(quote: QuoteDocument, frequency: ContractFrequency): ContractDocument["prix"] {
  const total = { htCents: quote.totalHtCents, ttcCents: quote.totalTtcCents };
  const following = quote.passagesSuivants ? { htCents: quote.passagesSuivants.totalHtCents, ttcCents: quote.passagesSuivants.totalTtcCents } : null;
  const parPassage = following ?? total;
  const premierPassage = following ? total : null;
  const n = PASSAGES_PER_YEAR[frequency];
  return {
    tauxTvaBp: quote.tauxTvaBp,
    mentionTva: quote.mentionTva,
    parPassage,
    premierPassage,
    annuelTtcCents: (premierPassage ?? parPassage).ttcCents + (n - 1) * parPassage.ttcCents,
    creditImpot: quote.creditImpot !== null,
  };
}

function plural(n: number, singular: string, pluralForm: string): string {
  return `${n} ${n > 1 ? pluralForm : singular}`;
}

/** Articles du contrat, dans l'ordre (texte figé). */
export function contractArticles(input: ContractBuildInput & { prix: ContractDocument["prix"]; formule: string; rythme: string }): ContractDocument["articles"] {
  const { quote, frequency, terms, prix } = input;
  const consumer = input.clientType === "particulier";
  const n = PASSAGES_PER_YEAR[frequency];
  const s = quote.societe;
  const email = s.email.trim();
  const site = s.siteWeb.trim().replace(/^https?:\/\//, "").replace(/\/$/, "");
  const articles: ContractDocument["articles"] = [];

  articles.push({
    titre: "Objet",
    texte:
      `Le prestataire assure le lavage régulier des vitres du client, à l'adresse d'intervention indiquée ci-dessus, ` +
      `selon la formule ${input.formule} (${input.rythme.toLowerCase()}) et le devis n° ${quote.numero} accepté par le client, qui fait partie du présent contrat.`,
  });

  const included = quote.lignes.filter((l) => l.montantCents > 0).map((l) => `- ${l.libelle}`);
  articles.push({
    titre: "Prestations comprises à chaque passage",
    texte: [
      included.length > 0 ? `Telles que détaillées au devis :\n${included.join("\n")}` : "Telles que détaillées au devis.",
      "Tout travail supplémentaire fait l'objet d'un devis séparé, accepté par le client avant d'être réalisé.",
    ].join("\n"),
  });

  const report =
    terms.delaiReportHeures > 0
      ? `Le client peut reporter un passage sans frais en prévenant le prestataire au moins ${plural(terms.delaiReportHeures, "heure", "heures")} à l'avance ; le passage est alors reprogrammé.`
      : "Le client peut reporter un passage sans frais ; le passage est alors reprogrammé.";
  articles.push({
    titre: "Fréquence et rendez-vous",
    texte:
      `Le prestataire intervient selon le rythme de la formule : ${input.rythme.toLowerCase()}${/par an/i.test(input.rythme) ? "" : `, soit ${plural(n, "passage", "passages")} par an`}. ` +
      "Chaque date est fixée d'un commun accord avant le passage, par téléphone, SMS ou email. " +
      `${report} En cas d'intempéries ou de conditions dangereuses, le prestataire peut reporter le passage à une date proche, sans frais pour le client.`,
  });

  articles.push({
    titre: "Accès et précautions",
    texte:
      "Le client donne accès aux vitres à nettoyer, y compris à l'intérieur lorsque la prestation le prévoit, et dégage leurs abords. " +
      "Il signale avant le passage tout vitrage fêlé ou fragile et tout film ou traitement particulier.",
  });

  const priceLines = prix.premierPassage
    ? [
        // Moins cher que les suivants : offre de bienvenue ; sinon c'est le passage sans la remise de fréquence.
        `${prix.premierPassage.ttcCents < prix.parPassage.ttcCents ? "Premier passage (offre de bienvenue)" : "Premier passage (sans la remise de passage régulier)"} : ${contractPrice(prix.premierPassage, prix.tauxTvaBp)}.`,
        `Passages suivants : ${contractPrice(prix.parPassage, prix.tauxTvaBp)} par passage.`,
      ]
    : [`${contractPrice(prix.parPassage, prix.tauxTvaBp)} par passage.`];
  articles.push({
    titre: "Prix",
    texte: [
      ...priceLines,
      `Montant estimé pour les 12 premiers mois (${plural(n, "passage", "passages")}) : ${formatEuros(prix.annuelTtcCents)}${prix.tauxTvaBp === null ? "" : " TTC"}.`,
      ...(prix.mentionTva ? [`${prix.mentionTva}.`.replace(/\.\.$/, ".")] : []),
      "Les prix sont fermes pendant la première année. Ensuite, toute modification est annoncée par écrit au moins un mois avant son application ; le client peut alors résilier le contrat sans frais avant son entrée en vigueur.",
    ].join("\n"),
  });

  articles.push({
    titre: "Paiement",
    texte: [
      "Une facture est établie après chaque passage.",
      `Conditions de paiement : ${quote.conditionsPaiement.trim() || TO_COMPLETE}`,
      ...(prix.creditImpot
        ? ["Les prestations ouvrent droit au crédit d'impôt des services à la personne ; une attestation fiscale annuelle est remise au client."]
        : []),
    ].join("\n"),
  });

  if (terms.garantie.trim()) articles.push({ titre: "Garantie", texte: terms.garantie.trim() });

  const notice = terms.preavisJours > 0 ? `avec un préavis de ${plural(terms.preavisJours, "jour", "jours")}` : "sans préavis";
  const duration =
    terms.dureeMois === 0
      ? [
          "Le contrat prend effet à sa signature, sans durée minimale d'engagement.",
          `Le client peut y mettre fin à tout moment, par email ou par courrier, ${notice}. Le prestataire peut y mettre fin dans les mêmes conditions.`,
        ]
      : [
          `Le contrat est conclu pour ${terms.dureeMois} mois à compter de sa signature, puis reconduit tacitement par périodes de ${terms.dureeMois} mois.`,
          ...(consumer
            ? [
                "Le prestataire informe le client par écrit, au plus tôt trois mois et au plus tard un mois avant la fin de chaque période, de la possibilité de ne pas reconduire le contrat (article L215-1 du Code de la consommation).",
              ]
            : []),
          `Chaque partie peut s'opposer à la reconduction par écrit, ${notice} avant l'échéance. Le client peut aussi résilier à tout moment pour un motif légitime (déménagement hors de la zone d'intervention, vente du bien).`,
        ];
  articles.push({ titre: "Durée et résiliation", texte: [...duration, "Seuls les passages réalisés sont dus."].join("\n") });

  if (consumer) {
    articles.push({
      titre: "Droit de rétractation",
      texte:
        `Lorsque le contrat est conclu à distance ou hors établissement, le client dispose de ${WITHDRAWAL_DAYS} jours à compter de sa signature pour se rétracter, ` +
        "sans avoir à donner de motif, en envoyant le formulaire joint ou toute déclaration dénuée d'ambiguïté (email ou courrier). " +
        "S'il souhaite que le premier passage ait lieu avant la fin de ce délai, il le demande expressément en cochant la case prévue ; " +
        "en cas de rétractation, il paie alors la part de la prestation déjà réalisée.",
    });
  }

  const insurance = s.assuranceRcPro.trim();
  articles.push({
    titre: "Responsabilité et assurance",
    texte: `Le prestataire répond des dommages causés par sa faute pendant les interventions.${insurance ? ` Il est assuré en responsabilité civile professionnelle : ${insurance}.` : ""}`,
  });

  articles.push({
    titre: "Données personnelles",
    texte:
      `Les coordonnées du client servent uniquement à l'exécution du contrat (rendez-vous, factures, suivi). Le client peut y accéder, les faire rectifier ou effacer en écrivant à ${email || TO_COMPLETE}.` +
      (site ? ` Politique de confidentialité : ${site}/confidentialite.` : ""),
  });

  articles.push({
    titre: "Réclamations et litiges",
    texte: consumer
      ? `Toute réclamation est adressée par écrit au prestataire${email ? ` (${email})` : ""}. À défaut d'accord, le client peut recourir gratuitement au médiateur de la consommation, dans un délai d'un an à compter de sa réclamation écrite : ${terms.mediateur.trim() || TO_COMPLETE}.`
      : `Toute réclamation est adressée par écrit au prestataire${email ? ` (${email})` : ""}. À défaut d'accord amiable, le litige est porté devant la juridiction compétente.`,
  });

  if (terms.clausesSupplementaires.trim()) articles.push({ titre: "Clauses particulières", texte: terms.clausesSupplementaires.trim() });
  return articles;
}

/** Contrat d'un devis figé à passages réguliers. Fonction pure (aucun accès à la base). */
export function buildContractDocument(input: ContractBuildInput): ContractDocument {
  const copy = FORMULAS_COPY.items[input.frequency];
  const prix = contractPrices(input.quote, input.frequency);
  return {
    version: 1,
    reference: input.quote.numero,
    dateEmission: input.quote.dateEmission,
    frequence: input.frequency,
    formule: copy.name,
    rythme: copy.rhythm,
    passagesParAn: PASSAGES_PER_YEAR[input.frequency],
    consommateur: input.clientType === "particulier",
    societe: input.quote.societe,
    client: input.quote.client,
    prestation: input.quote.prestation,
    prix,
    articles: contractArticles({ ...input, prix, formule: copy.name, rythme: copy.rhythm }),
  };
}

/**
 * Établit et enregistre le contrat d'un devis qui vient d'être figé, s'il prévoit des passages
 * réguliers ; rien pour un passage unique. À appeler DANS la transaction de validation, juste
 * après `freezeQuoteDocument` (même numéro, mêmes montants, mêmes réglages du moment).
 */
export async function freezeContractDocument(tx: DbOrTx, quoteId: string, quoteDoc: QuoteDocument): Promise<ContractDocument | null> {
  const [row] = await tx
    .select({ inputs: quotes.inputs, clientType: contacts.type })
    .from(quotes)
    .innerJoin(leads, eq(leads.id, quotes.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(quotes.id, quoteId))
    .limit(1);
  if (!row) throw new Error(`Devis introuvable : ${quoteId}`);
  const frequency = quoteFrequency(row.inputs);
  if (!isContractFrequency(frequency)) return null;
  const terms = await getSetting(tx, "contrat");
  const contrat = buildContractDocument({ quote: quoteDoc, frequency, clientType: row.clientType, terms });
  await tx.update(quotes).set({ inputs: { ...(row.inputs ?? {}), contrat } }).where(eq(quotes.id, quoteId));
  return contrat;
}

/** Nom du fichier téléchargé. */
export function contractPdfFilename(doc: Pick<ContractDocument, "reference">): string {
  return `contrat-${doc.reference.replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
}
