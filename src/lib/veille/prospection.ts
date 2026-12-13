/**
 * Prospection B2B par email (phase 5b-2, SPEC « Agent 5 », point 5).
 *
 * L'agent 5 ne contacte jamais personne : c'est une personne de l'équipe qui, depuis l'écran
 * Veille, saisit l'adresse professionnelle trouvée sur le site de l'entreprise et fait préparer
 * le brouillon. Le brouillon part dans la file « À valider » (toujours, même si le modèle a été
 * approuvé) ; une fois validé, il est envoyé par la boîte de la société (SMTP, IONOS), avec le
 * lien de désinscription et l'information RGPD (art. 14) en pied de page.
 *
 * Garde-fous (codés ici ou dans lib/messaging) :
 * - jamais un marché public (on répond sur la plateforme de l'acheteur, pas par prospection) ;
 * - jamais une adresse inscrite sur la liste d'opposition, ni un contact opposé ;
 * - un seul email de prospection par prospect (clé d'idempotence `prospection:<lead>`) ;
 * - plafond quotidien (`veille.emailsProspectionParJour`), réputation de la boîte d'envoi ;
 * - boîte d'envoi branchée, sauf simulation générale (rien ne part alors) ;
 * - aucun texte n'est écrit par l'IA : modèle de Réglages > Modèles, accroche tirée par le code
 *   de la source publique (nombre de copropriétés, commune), jamais de prix.
 */
import { and, count, eq, gte, inArray, ne } from "drizzle-orm";
import { contacts, leads, messages, type Lead } from "@/db/schema";
import type { Db } from "@/db/types";
import { localDateKey, startOfLocalDay } from "@/lib/agenda";
import { changeLeadStatus, recordLeadEvent } from "@/lib/crm";
import { normalizeEmail } from "@/lib/crm/normalize";
import { isUuid } from "@/lib/crm/utils";
import { VEILLE_SOURCES } from "@/lib/domain";
import {
  isAnyOptedOut,
  PROSPECTION_TEMPLATE_KEYS,
  seedDefaultTemplates,
  sendTemplatedMessage,
  type MessagingDeps,
  type ProspectionTemplateKey,
  withDe,
} from "@/lib/messaging";
import { getSetting } from "@/lib/settings";

export type ProspectionDeps = {
  messaging: MessagingDeps;
  /** Adresse du site (signature de l'email). */
  appUrl: string;
  /** Boîte d'envoi branchée (SMTP_HOST, SMTP_USER, SMTP_PASSWORD). */
  mailboxReady: boolean;
};

export type PrepareProspectEmailInput = {
  leadId: string;
  email: string;
  /** Personne qui signe l'email (et le valide). */
  user: { id: string; fullName: string | null };
  /** Préparé par l'agent 5 (adresse trouvée sur le site de l'entreprise) plutôt que d'un clic. */
  auto?: boolean;
};

export type PrepareProspectEmailResult = { messageId: string; approvalId: string; simulation: boolean };

/** Refus lisible par l'équipe : rien n'a été préparé. */
export class ProspectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProspectionError";
  }
}

/** Type d'événement écrit dans l'historique du prospect. */
export const PROSPECTION_EVENT_TYPE = "email_prospection_prepare";

export function prospectionIdempotencyKey(leadId: string): string {
  return `prospection:${leadId}`;
}

type VeillePayload = Record<string, unknown>;

function payloadOf(lead: Lead): VeillePayload {
  return ((lead.rawPayload as { veille?: VeillePayload } | null)?.veille ?? {}) as VeillePayload;
}

/** Texte d'une source publique remis sur une ligne, sans caractères de contrôle, longueur bornée. */
function oneLine(value: unknown, max = 80): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

/** Nom écrit en capitales dans un registre public (« RESIDENCE LES TILLEULS ») remis en casse ordinaire. */
function softCase(text: string): string {
  if (text !== text.toUpperCase()) return text;
  return text
    .toLowerCase()
    .split(" ")
    .map((w, i) => (i > 0 && /^(de|du|des|la|le|les|et|d'|l')$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/**
 * Modèle et phrase d'accroche, tirés de la source publique du prospect (jamais d'une personne).
 * Syndic : copropriétés gérées dans la zone (registre national) et un immeuble, sans chiffre.
 * Société : nom et commune de l'installation (BODACC).
 * Commerce déjà installé (Sirene) : il est près de chez nous, rien de plus.
 */
export function prospectionDraftFor(lead: Pick<Lead, "source" | "city" | "rawPayload">, companyName: string | null): {
  templateKey: ProspectionTemplateKey;
  accroche: string;
} {
  const p = payloadOf(lead as Lead);
  if (lead.source === "veille_rnic") {
    const n = typeof p.coproCount === "number" && p.coproCount > 0 ? Math.round(p.coproCount) : null;
    const buildings = Array.isArray(p.buildings) ? (p.buildings as Array<{ name?: unknown }>) : [];
    const building = buildings.map((b) => oneLine(b?.name, 60)).find((name): name is string => Boolean(name));
    // Ton d'une personne qui connaît le quartier : l'immeuble, pas le décompte du registre.
    const one = n === 1;
    const managed = one ? "une copropriété" : n === null ? "des copropriétés" : "plusieurs copropriétés";
    const example = building ? `${one ? "," : ", dont"} « ${softCase(building)} »` : "";
    return {
      templateKey: "prospection_syndic",
      accroche: `Votre cabinet gère ${managed} près de chez nous${example}.`,
    };
  }
  const name = oneLine(companyName) ?? oneLine(p.name);
  const city = oneLine(lead.city, 60) ?? oneLine(p.city, 60);
  if (lead.source === "veille_sirene") {
    // Commerce déjà installé : seulement ce qui est vrai (il est dans la zone). Pas de commune :
    // le répertoire l'écrit en capitales sans accents (« LE MEE-SUR-SEINE »).
    return { templateKey: "prospection_entreprise", accroche: "Votre établissement est près de chez nous, alors je me permets de vous écrire." };
  }
  return {
    templateKey: "prospection_entreprise",
    accroche: name
      ? `J'ai vu passer l'installation ${withDe(softCase(name))}${city ? ` à ${softCase(city)}` : ""}. Bienvenue, et bon démarrage !`
      : "Votre entreprise vient de s'installer près de chez nous. Bienvenue, et bon démarrage !",
  };
}

/** Emails de prospection préparés depuis minuit (heure locale), quel que soit leur sort. */
export async function countProspectionEmailsToday(db: Db, now: Date, timeZone: string): Promise<number> {
  const since = startOfLocalDay(localDateKey(now, timeZone), timeZone);
  const [row] = await db
    .select({ value: count() })
    .from(messages)
    .where(and(inArray(messages.templateKey, [...PROSPECTION_TEMPLATE_KEYS]), gte(messages.createdAt, since)));
  return row?.value ?? 0;
}

/**
 * « Préparer un email » : enregistre l'adresse professionnelle sur la fiche, prépare le brouillon
 * dans la file « À valider », puis fait entrer le prospect dans le pipeline (« Qualifié », au nom
 * de la personne). Rien ne part avant la validation.
 */
export async function prepareProspectEmail(deps: ProspectionDeps, input: PrepareProspectEmailInput): Promise<PrepareProspectEmailResult> {
  const db = deps.messaging.db;
  const now = deps.messaging.now();

  if (!isUuid(input.leadId)) throw new ProspectionError("Prospect introuvable.");
  const [row] = await db
    .select({ lead: leads, contact: contacts })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(leads.id, input.leadId))
    .limit(1);
  if (!row || !VEILLE_SOURCES.includes(row.lead.source)) throw new ProspectionError("Prospect introuvable.");
  const { lead, contact } = row;
  if (lead.status !== "nouveau") throw new ProspectionError("Ce prospect a déjà été traité.");
  if (lead.source === "veille_boamp") {
    throw new ProspectionError("Un marché public se gagne en répondant sur la plateforme de l'acheteur, pas par un email de prospection.");
  }
  if (contact.type !== "pro") throw new ProspectionError("La prospection par email ne vise que des professionnels.");

  const email = normalizeEmail(input.email);
  if (!email) throw new ProspectionError("Adresse email invalide.");
  if (contact.oppositionAt || (await isAnyOptedOut(db, { emails: [email] }))) {
    throw new ProspectionError("Cette adresse a demandé à ne plus recevoir nos messages : rien n'est préparé.");
  }
  const [other] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.emailNormalized, email), ne(contacts.id, contact.id)))
    .limit(1);
  if (other) throw new ProspectionError("Cette adresse est déjà sur une autre fiche du CRM (Contacts) : rien n'est préparé.");

  const [already] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.leadId, lead.id), inArray(messages.templateKey, [...PROSPECTION_TEMPLATE_KEYS])))
    .limit(1);
  if (already) throw new ProspectionError("Un email de prospection a déjà été préparé pour ce prospect.");

  const [agents, veille, horaires] = await Promise.all([getSetting(db, "agents"), getSetting(db, "veille"), getSetting(db, "horaires")]);
  if (!deps.mailboxReady && !agents.simulationGlobale) {
    throw new ProspectionError(
      "La boîte d'envoi n'est pas encore branchée (SMTP_HOST, SMTP_USER, SMTP_PASSWORD dans Vercel) : rien n'est préparé.",
    );
  }
  const perDay = veille.emailsProspectionParJour;
  if (perDay === 0) throw new ProspectionError("La prospection par email est coupée (plafond à 0 dans Réglages > Veille B2B).");
  if ((await countProspectionEmailsToday(db, now, horaires.fuseau)) >= perDay) {
    throw new ProspectionError(`Plafond du jour atteint (${perDay} emails de prospection) : la suite demain, ou relevez-le dans Réglages > Veille B2B.`);
  }

  // Modèles créés à leur première utilisation (visibles ensuite dans Réglages > Modèles).
  await seedDefaultTemplates(db, PROSPECTION_TEMPLATE_KEYS);
  await db.update(contacts).set({ email, emailNormalized: email, updatedAt: now }).where(eq(contacts.id, contact.id));

  const draft = prospectionDraftFor(lead, contact.companyName);
  const company = await getSetting(db, "societe");
  const outcome = await sendTemplatedMessage(deps.messaging, {
    sentBy: input.user.id,
    // Décision humaine : l'interrupteur de l'agent 5 ne s'applique pas, la simulation générale si.
    agent: null,
    leadId: lead.id,
    contactId: contact.id,
    templateKey: draft.templateKey,
    channel: "email",
    variables: {
      nom_entreprise: oneLine(contact.companyName) ?? "",
      accroche: draft.accroche,
      signature: oneLine(input.user.fullName) ?? `L'équipe ${company.nom}`,
      lien_site: deps.appUrl.replace(/\/+$/, ""),
    },
    idempotencyKey: prospectionIdempotencyKey(lead.id),
    purpose: "prospection",
  });
  if (outcome.status !== "en_attente_validation" || !outcome.approvalId) {
    throw new ProspectionError(
      outcome.detail === "opposition"
        ? "Cette adresse a demandé à ne plus recevoir nos messages : rien n'est préparé."
        : `Brouillon non préparé (${outcome.detail ?? outcome.status}).`,
    );
  }

  const actor = input.auto ? { actorType: "agent" as const, actorId: "veille" } : { actorType: "humain" as const, actorId: input.user.id };
  await db.transaction(async (tx) => {
    await changeLeadStatus(tx, { leadId: lead.id, to: "qualifie", ...actor });
    await tx.update(leads).set({ assignedTo: input.user.id }).where(eq(leads.id, lead.id));
    await recordLeadEvent(tx, {
      leadId: lead.id,
      type: PROSPECTION_EVENT_TYPE,
      // Identifiants seulement : ni l'adresse ni le texte de l'email.
      data: { messageId: outcome.messageId, approvalId: outcome.approvalId, templateKey: draft.templateKey, ...(input.auto ? { auto: true } : {}) },
      ...actor,
    });
  });
  return { messageId: outcome.messageId, approvalId: outcome.approvalId, simulation: agents.simulationGlobale };
}
