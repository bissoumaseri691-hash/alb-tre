import { and, asc, eq, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  approvals,
  contacts,
  leads,
  messages,
  templates,
  type Contact,
  type Lead,
  type Message,
  type Template,
} from "@/db/schema";
import type { Db, DbOrTx } from "@/db/types";
import { isMobilePhone, normalizeEmail, normalizePhone } from "@/lib/crm/normalize";
import { AGENT_KEYS, INBOUND_SOURCES, type AgentKey, type MessageStatus } from "@/lib/domain";
import { env } from "@/lib/env";
import { getSetting, type SettingValue } from "@/lib/settings";
import { stripAiDisclosure } from "./disclosure";
import { emailAssets } from "./email-assets";
import { withDe } from "./french";
import { renderEmailHtml } from "./html";
import { isAnyOptedOut } from "./opt-out";
import { ProviderConfigError, type EmailAttachment, type EmailMessage, type EmailProvider, type SmsProvider } from "./providers";
import { renderTemplate } from "./render";
import { maskRecipient, sanitizeErrorMessage, sanitizeFirstName } from "./sanitize";
import {
  isProspectionFollowUp,
  isProspectionTemplate,
  PROSPECTION_TEMPLATE_KEYS,
  SYSTEM_TEMPLATE_VARIABLES,
  TEMPLATE_LABELS,
  TEMPLATE_VARIABLES,
  type TemplateKey,
} from "./templates";
import {
  UNSUBSCRIBE_PATH,
  buildOneClickUnsubscribeUrl,
  buildUnsubscribeUrl,
  createUnsubscribeToken,
} from "./unsubscribe";

/**
 * Envoi idempotent d'un message à partir d'un modèle (email ou SMS).
 *
 * Ordre des opérations (il compte) :
 * 1. idempotence : une clé déjà connue renvoie le message existant ; seul un message `echec`
 *    (ou `en_file` abandonné depuis plus de EN_FILE_LEASE_MS) est renvoyé au fournisseur ;
 * 2. modèle (clé, canal) — absent => erreur ;
 * 3. destinataire (email normalisé ou mobile E.164) — absent => `bloque` / `destinataire_absent` ;
 * 4. garde-fous : opposition (contact ou liste `opt_outs`), consentement selon le but, agent arrêté ;
 * 5. rendu (sans mention « Assistant automatique », retirée le 13 décembre 2026) + pied de page des emails ;
 * 6. modèle non pré-approuvé => `en_attente_validation` + demande dans la file « À valider » ;
 * 7. mode simulation (global ou de l'agent) => `simule`, rien n'est envoyé ;
 * 8. sinon `en_file`, appel au fournisseur avec la clé d'idempotence, puis `envoye` (ou `echec`).
 *
 * Règles de consentement (volontairement strictes) :
 * - `reponse_demande` : consentement enregistré OU contact professionnel, ET (si un lead est donné)
 *   lead issu d'une source entrante (Meta Lead Ads, site) ;
 * - `prospection` : uniquement vers un contact professionnel (B2B), toujours par la file de
 *   validation (même si le modèle a été approuvé), et envoyé par la boîte de la société
 *   (`prospectionEmail`, SMTP), jamais par Resend ;
 * - `relance` et `avis` : consentement enregistré obligatoire (l'exception « client existant pour
 *   des services analogues » n'est pas appliquée automatiquement).
 */

export const SEND_PURPOSES = ["reponse_demande", "relance", "prospection", "avis"] as const;
export type SendPurpose = (typeof SEND_PURPOSES)[number];

export type SendTemplatedInput = {
  /** Clé d'agent ou id utilisateur à l'origine de l'envoi. */
  sentBy: string;
  agent: AgentKey | null;
  leadId: string | null;
  contactId: string;
  templateKey: string;
  channel: "email" | "sms";
  /** Variables fournies par l'appelant (prenom, service, lien_formulaire…). */
  variables: Record<string, string>;
  /** <= 256 caractères (limite Resend). */
  idempotencyKey: string;
  purpose: SendPurpose;
};

export type SendOutcome = { messageId: string; status: MessageStatus; approvalId?: string; detail?: string };

/** Mode d'envoi : interrupteur et simulation (global ou par agent). */
export type SendMode = { simulation: boolean; canRun: boolean; reason?: string };
export type SendModeResolver = (db: DbOrTx, agent: AgentKey | null, now: Date) => Promise<SendMode>;

export type MessagingDeps = {
  db: Db;
  email: EmailProvider;
  sms: SmsProvider;
  now: () => Date;
  /** Optionnel : par défaut, `getAgentControl` (lib/agents) ou la simulation globale si pas d'agent. */
  sendMode?: SendModeResolver;
  /**
   * Optionnel : pièces jointes d'un email, recalculées à chaque essai à partir du message (ex. PDF
   * du devis, retrouvé par la clé d'idempotence `devis:<id>:envoi`). Jamais stockées dans `messages`.
   */
  attachmentsFor?: (row: Message) => Promise<EmailAttachment[]>;
  /**
   * Envoi des emails de prospection B2B (boîte de la société, SMTP). Absent : un email de
   * prospection validé passe en `echec` avec un message clair ; il ne part jamais par `email`.
   */
  prospectionEmail?: EmailProvider;
};

/** Page de la politique de confidentialité (information RGPD art. 14 dans la prospection). */
export const PRIVACY_PATH = "/confidentialite";

/** Motifs de blocage enregistrés dans `messages.status_detail`. */
export const BLOCK_REASONS = {
  destinataireAbsent: "destinataire_absent",
  numeroNonMobile: "numero_non_mobile",
  opposition: "opposition",
  consentementAbsent: "consentement_absent",
  agentArrete: "agent_arrete",
  validationRefusee: "validation_refusee",
} as const;

/** Au-delà, un message resté `en_file` est considéré comme abandonné (processus interrompu) et peut être repris. */
export const EN_FILE_LEASE_MS = 5 * 60_000;

export class TemplateNotFoundError extends Error {
  constructor(key: string, channel: string) {
    super(`Modèle de message introuvable : « ${key} » (${channel}).`);
    this.name = "TemplateNotFoundError";
  }
}

export class ApprovalNotGrantedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApprovalNotGrantedError";
  }
}

/** Échec du fournisseur : le message est en `echec` (détail nettoyé), l'étape peut être rejouée. */
export class MessageSendError extends Error {
  constructor(
    message: string,
    public readonly messageId: string,
  ) {
    super(message);
    this.name = "MessageSendError";
  }
}

const SendTemplatedInputSchema = z.object({
  sentBy: z.string().trim().min(1).max(100),
  agent: z.enum(AGENT_KEYS).nullable(),
  leadId: z.uuid().nullable(),
  contactId: z.uuid(),
  templateKey: z.string().trim().min(1).max(100),
  channel: z.enum(["email", "sms"]),
  variables: z.record(z.string(), z.string().max(2000)),
  idempotencyKey: z.string().min(1).max(256),
  purpose: z.enum(SEND_PURPOSES),
});

type Company = SettingValue<"societe">;

// ---------------------------------------------------------------------------
// Mode d'envoi (coupe-circuit)
// ---------------------------------------------------------------------------

/**
 * Résolveur par défaut : `getAgentControl` (lib/agents) pour un envoi d'agent ; sans agent
 * (envoi décidé par un humain), seule la simulation GLOBALE s'applique.
 * Le module agents (et sa dépendance au calcul du coût IA) est chargé à la demande : importer
 * lib/messaging pour ses fonctions pures (rendu, jetons, canal) ne le charge pas.
 */
export const defaultSendModeResolver: SendModeResolver = async (db, agent, now) => {
  if (agent) {
    const { getAgentControl } = await import("@/lib/agents");
    const control = await getAgentControl(db, agent, now);
    return { simulation: control.simulation, canRun: control.canRun, reason: control.reason };
  }
  const agents = await getSetting(db, "agents");
  return { simulation: agents.simulationGlobale, canRun: true };
};

function resolveMode(deps: MessagingDeps, agent: AgentKey | null, now: Date): Promise<SendMode> {
  return (deps.sendMode ?? defaultSendModeResolver)(deps.db, agent, now);
}

function asAgentKey(value: string | null): AgentKey | null {
  return value && (AGENT_KEYS as readonly string[]).includes(value) ? (value as AgentKey) : null;
}

// ---------------------------------------------------------------------------
// Lectures
// ---------------------------------------------------------------------------

async function findMessageByKey(db: DbOrTx, key: string): Promise<Message | null> {
  const rows = await db.select().from(messages).where(eq(messages.idempotencyKey, key)).limit(1);
  return rows[0] ?? null;
}

async function findMessageById(db: DbOrTx, id: string): Promise<Message | null> {
  const rows = await db.select().from(messages).where(eq(messages.id, id)).limit(1);
  return rows[0] ?? null;
}

async function findTemplate(db: DbOrTx, key: string, channel: "email" | "sms"): Promise<Template | null> {
  const rows = await db
    .select()
    .from(templates)
    .where(and(eq(templates.key, key), eq(templates.channel, channel)))
    .limit(1);
  return rows[0] ?? null;
}

async function findContact(db: DbOrTx, id: string): Promise<Contact | null> {
  const rows = await db.select().from(contacts).where(eq(contacts.id, id)).limit(1);
  return rows[0] ?? null;
}

async function findLead(db: DbOrTx, id: string): Promise<Lead | null> {
  const rows = await db.select().from(leads).where(eq(leads.id, id)).limit(1);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Destinataire et garde-fous
// ---------------------------------------------------------------------------

type RecipientResolution = { ok: true; value: string } | { ok: false; value: string | null; detail: string };

function resolveRecipient(contact: Contact, channel: "email" | "sms"): RecipientResolution {
  if (channel === "email") {
    const email = normalizeEmail(contact.emailNormalized ?? contact.email);
    return email ? { ok: true, value: email } : { ok: false, value: null, detail: BLOCK_REASONS.destinataireAbsent };
  }
  const phone = contact.phoneE164 ?? normalizePhone(contact.phone);
  if (!phone) return { ok: false, value: null, detail: BLOCK_REASONS.destinataireAbsent };
  if (!isMobilePhone(phone)) return { ok: false, value: phone, detail: BLOCK_REASONS.numeroNonMobile };
  return { ok: true, value: phone };
}

async function isContactOpposed(
  db: DbOrTx,
  contact: Contact | null,
  channel: string,
  recipient: string | null,
): Promise<boolean> {
  if (contact?.oppositionAt) return true;
  return isAnyOptedOut(db, {
    emails: [contact?.emailNormalized, contact?.email, channel === "email" ? recipient : null],
    phones: [contact?.phoneE164, contact?.phone, channel === "sms" ? recipient : null],
  });
}

function hasLegalBasis(contact: Contact, lead: Lead | null, purpose: SendPurpose): boolean {
  const hasConsent = contact.consentAt !== null;
  switch (purpose) {
    case "reponse_demande":
      return (hasConsent || contact.type === "pro") && (lead === null || INBOUND_SOURCES.includes(lead.source));
    case "prospection":
      return contact.type === "pro";
    case "relance":
    case "avis":
      return hasConsent;
  }
}

// ---------------------------------------------------------------------------
// Contenu
// ---------------------------------------------------------------------------

function footerReason(purpose: SendPurpose | null, companyName: string): string {
  switch (purpose) {
    case "reponse_demande":
    case "relance":
      return `Vous recevez ce message suite à votre demande auprès ${withDe(companyName)}.`;
    case "avis":
      return `Vous recevez ce message car vous êtes client ${withDe(companyName)}.`;
    case "prospection":
      return "Vous recevez ce message dans le cadre de votre activité professionnelle.";
    default:
      return `Vous recevez ce message de la part ${withDe(companyName)}.`;
  }
}

/**
 * Information due à un professionnel dont l'adresse n'a pas été recueillie auprès de lui
 * (RGPD art. 14) : source, finalité, base légale, durée de conservation et droits.
 */
function prospectionNotice(privacyUrl: string): string {
  return [
    "Votre adresse professionnelle provient d'une source publique (site ou annuaire de votre entreprise). Elle sert seulement à vous présenter nos services (intérêt légitime) et n'est gardée que 3 ans au plus sans réponse.",
    `Vos droits et notre politique de confidentialité : ${privacyUrl}`,
  ].join("\n");
}

/** Pied de page des emails : identité de l'expéditeur et lien de désinscription. */
export function buildEmailFooter(company: Company, unsubscribeUrl: string, purpose: SendPurpose | null, appUrl?: string): string {
  const identity = [
    company.nom,
    company.raisonSociale && company.raisonSociale !== company.nom ? company.raisonSociale : null,
    // Adresse publique d'abord (siège au domicile du dirigeant) : la rue ne part pas dans les emails.
    company.adressePublique.trim() || company.adresse || null,
    company.siret ? `SIRET ${company.siret}` : null,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" – ");
  return [
    "",
    "",
    "-- ",
    identity,
    footerReason(purpose, company.nom),
    ...(purpose === "prospection" && appUrl ? [prospectionNotice(`${appUrl.replace(/\/+$/, "")}${PRIVACY_PATH}`)] : []),
    `Pour ne plus recevoir de messages ${withDe(company.nom)} : ${unsubscribeUrl}`,
  ].join("\n");
}

function unsubscribeKind(channel: string): "email" | "phone" {
  return channel === "email" ? "email" : "phone";
}

function renderContent(p: {
  template: Template;
  input: z.infer<typeof SendTemplatedInputSchema>;
  company: Company;
  recipient: string | null;
  appUrl: string;
  now: Date;
}): { subject: string | null; content: string } {
  const { template, input, company, recipient, appUrl, now } = p;
  const unsubscribeUrl = recipient
    ? buildUnsubscribeUrl(appUrl, createUnsubscribeToken({ kind: unsubscribeKind(input.channel), value: recipient }, now))
    : "";

  // Les variables système priment : l'appelant ne peut pas changer le nom de la société ni le lien.
  const callerValues = Object.fromEntries(
    Object.entries(input.variables).filter(([k]) => !(SYSTEM_TEMPLATE_VARIABLES as readonly string[]).includes(k)),
  );
  const values: Record<string, string> = {
    ...callerValues,
    nom_societe: company.nom,
    telephone_societe: company.telephone,
    lien_desinscription: unsubscribeUrl,
  };
  const allowed = template.variables.filter((v) => (TEMPLATE_VARIABLES as readonly string[]).includes(v));

  // Aucun message ne porte la mention « Assistant automatique » (voir disclosure.ts) : retirée
  // aussi des modèles écrits avant ce choix.
  let content = stripAiDisclosure(renderTemplate(template.body, values, allowed));
  let subject: string | null = null;
  if (input.channel === "email") {
    content += buildEmailFooter(company, unsubscribeUrl, input.purpose, appUrl);
    subject = template.subject ? renderTemplate(template.subject, values, allowed) : `Message de ${company.nom}`;
  }
  return { subject, content };
}

/**
 * Contenu définitif d'un message existant (validé ou repris) : la mention IA est réimposée et,
 * pour un email, le pied de page de désinscription est rajouté s'il a disparu (modification humaine).
 */
function finalizeContent(row: Message, company: Company, appUrl: string): string {
  let content = stripAiDisclosure(row.content);
  if (row.channel === "email" && row.recipient && !content.includes(`${UNSUBSCRIBE_PATH}?t=`)) {
    const token = createUnsubscribeToken({ kind: "email", value: row.recipient }, row.createdAt);
    content += buildEmailFooter(company, buildUnsubscribeUrl(appUrl, token), isProspectionTemplate(row.templateKey) ? "prospection" : null, appUrl);
  }
  return content;
}

/**
 * En-têtes List-Unsubscribe (RFC 2369 / 8058). Le jeton est dérivé de la date de création du
 * message : un nouvel essai envoie exactement la même requête (exigé par l'idempotence Resend).
 */
/** Réponse du client vers l'email de la société (Réglages > Société), s'il est valide. */
function replyToFor(company: Company): { replyTo?: string } {
  const replyTo = normalizeEmail(company.email);
  return replyTo ? { replyTo } : {};
}

function emailHeaders(row: Message, appUrl: string): Record<string, string> | undefined {
  if (!row.recipient) return undefined;
  const token = createUnsubscribeToken({ kind: "email", value: row.recipient }, row.createdAt);
  return {
    "List-Unsubscribe": `<${buildOneClickUnsubscribeUrl(appUrl, token)}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

function approvalSummary(templateKey: string, channel: "email" | "sms", contact: Contact): string {
  if (isProspectionTemplate(templateKey)) {
    const company = (contact.companyName ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "un professionnel";
    // Les réponses arrivent dans la boîte de la société, pas dans l'application : à vérifier avant.
    const check = "vérifiez d'abord dans la boîte de la société qu'il n'a pas déjà répondu.";
    if (templateKey === "prospection_relance") return `Relance de prospection à ${company} : ${check}`;
    if (templateKey === "prospection_derniere") return `Dernier email de prospection à ${company} : ${check}`;
    return `Email de prospection à ${company} : à relire avant envoi, il partira de la boîte de la société.`;
  }
  const label = TEMPLATE_LABELS[templateKey as TemplateKey] ?? `Message « ${templateKey} »`;
  const who = sanitizeFirstName(contact.firstName) ?? "un contact";
  return `${label} par ${channel === "email" ? "email" : "SMS"} à ${who} : modèle non pré-approuvé, validation requise avant envoi.`;
}

// ---------------------------------------------------------------------------
// Écritures
// ---------------------------------------------------------------------------

function outcomeOf(row: Message): SendOutcome {
  const outcome: SendOutcome = { messageId: row.id, status: row.status };
  if (row.approvalId) outcome.approvalId = row.approvalId;
  if (row.status === "en_file") outcome.detail = "envoi_en_cours";
  else if (row.statusDetail) outcome.detail = row.statusDetail;
  return outcome;
}

async function insertMessage(db: DbOrTx, values: typeof messages.$inferInsert): Promise<Message | null> {
  const rows = await db
    .insert(messages)
    .values(values)
    .onConflictDoNothing({ target: messages.idempotencyKey })
    .returning();
  return rows[0] ?? null;
}

function leaseCutoff(now: Date): Date {
  return new Date(now.getTime() - EN_FILE_LEASE_MS);
}

function isLeaseExpired(row: Message, now: Date): boolean {
  return row.updatedAt.getTime() < leaseCutoff(now).getTime();
}

/** Condition « ce message peut être pris en charge maintenant » (verrou optimiste). */
function claimCondition(id: string, statuses: MessageStatus[], now: Date): SQL | undefined {
  return and(
    eq(messages.id, id),
    or(inArray(messages.status, statuses), and(eq(messages.status, "en_file"), lt(messages.updatedAt, leaseCutoff(now)))),
  );
}

/** Applique une transition si le message est toujours dans l'état attendu, sinon relit l'état courant. */
async function transition(
  db: DbOrTx,
  id: string,
  condition: SQL | undefined,
  set: Partial<typeof messages.$inferInsert>,
): Promise<SendOutcome> {
  const rows = await db.update(messages).set(set).where(condition).returning();
  const row = rows[0] ?? (await findMessageById(db, id));
  if (!row) throw new Error(`Message introuvable : ${id}`);
  return outcomeOf(row);
}

/**
 * Version HTML d'un email. Prospection : une lettre de personne à personne, logo sous la
 * signature. Clients : logo en tête et photo de l'équipe (voir `html.ts`).
 */
function emailHtml(row: Message, content: string, subject: string, company: Company): string {
  const assets = emailAssets(env().APP_URL, company.nom);
  const prospection = isProspectionTemplate(row.templateKey);
  return renderEmailHtml({
    subject,
    content,
    companyName: company.nom,
    inkColor: company.couleurPrincipale,
    layout: prospection ? "lettre" : "vitrine",
    logo: assets.logo,
    ...(prospection ? {} : { hero: assets.equipe }),
  });
}

/** Appel au fournisseur pour un message `en_file` que l'on détient, puis enregistrement du résultat. */
/** Message-ID tel que posé par la boîte d'envoi (`<…@domaine>`) : rien d'autre n'entre dans un en-tête. */
const MESSAGE_ID_RE = /^<[^<>\s@]{1,200}@[^<>\s@]{1,200}>$/;

/**
 * Relance de prospection : Message-ID des emails déjà partis vers ce prospect (premier email,
 * relance), du plus ancien au plus récent, pour que la relance arrive dans la même conversation.
 */
async function prospectionThread(db: DbOrTx, row: Message): Promise<EmailMessage["thread"] | undefined> {
  if (!row.leadId || !isProspectionFollowUp(row.templateKey)) return undefined;
  const earlier = await db
    .select({ providerId: messages.providerId })
    .from(messages)
    .where(
      and(
        eq(messages.leadId, row.leadId),
        inArray(messages.templateKey, [...PROSPECTION_TEMPLATE_KEYS]),
        eq(messages.status, "envoye"),
        isNotNull(messages.sentAt),
        ne(messages.id, row.id),
      ),
    )
    .orderBy(asc(messages.sentAt));
  const ids = earlier.map((r) => r.providerId).filter((id): id is string => typeof id === "string" && MESSAGE_ID_RE.test(id));
  if (ids.length === 0) return undefined;
  return { inReplyTo: ids[ids.length - 1], references: ids };
}

async function callProvider(deps: MessagingDeps, row: Message, company: Company): Promise<SendOutcome> {
  const { db } = deps;
  const recipient = row.recipient;
  if (!recipient) throw new Error(`Message ${row.id} sans destinataire.`);
  const idempotencyKey = row.idempotencyKey ?? `message:${row.id}`;
  // Message écrit avant le 13 décembre 2026 (nouvel essai, brouillon validé) : sans la mention.
  const content = stripAiDisclosure(row.content);

  let providerId: string;
  try {
    if (row.channel === "email") {
      // Prospection : boîte de la société uniquement ; les réponses y reviennent sans Reply-To.
      const prospection = isProspectionTemplate(row.templateKey);
      const provider = prospection ? deps.prospectionEmail : deps.email;
      if (!provider) {
        throw new ProviderConfigError("Boîte d'envoi de la prospection non branchée : rien n'est parti (SMTP_HOST, SMTP_USER, SMTP_PASSWORD).");
      }
      const attachments = deps.attachmentsFor ? await deps.attachmentsFor(row) : [];
      const thread = prospection ? await prospectionThread(db, row) : undefined;
      // Copie au dirigeant de chaque email de prospection (Réglages > Veille B2B).
      const copy = prospection ? normalizeEmail((await getSetting(db, "veille")).copieProspection) : null;
      const subject = row.subject ?? `Message de ${company.nom}`;
      const res = await provider.send({
        to: recipient,
        subject,
        text: content,
        // Même texte, mis en page aux couleurs de la société ; la version texte reste jointe.
        html: emailHtml(row, content, subject, company),
        idempotencyKey,
        ...(prospection ? {} : replyToFor(company)),
        headers: emailHeaders(row, env().APP_URL),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(thread ? { thread } : {}),
        ...(copy && copy !== normalizeEmail(recipient) ? { bcc: copy } : {}),
      });
      providerId = res.providerId;
    } else if (row.channel === "sms") {
      const res = await deps.sms.send({ to: recipient, text: content, idempotencyKey });
      providerId = res.providerId;
    } else {
      throw new Error(`Canal non pris en charge : ${row.channel}`);
    }
  } catch (err) {
    const detail = sanitizeErrorMessage(err);
    const failedAt = deps.now();
    await db
      .update(messages)
      .set({ status: "echec", statusDetail: detail, attempts: sql`${messages.attempts} + 1`, updatedAt: failedAt })
      .where(eq(messages.id, row.id));
    console.error("[messaging] Échec d'envoi", {
      messageId: row.id,
      channel: row.channel,
      recipient: maskRecipient(row.channel, recipient),
      detail,
    });
    throw new MessageSendError(`Échec d'envoi du message ${row.id} : ${detail}`, row.id);
  }

  const sentAt = deps.now();
  await db.transaction(async (tx) => {
    await tx
      .update(messages)
      .set({
        status: "envoye",
        providerId,
        sentAt,
        statusDetail: null,
        attempts: sql`${messages.attempts} + 1`,
        updatedAt: sentAt,
      })
      .where(eq(messages.id, row.id));
    if (row.contactId) {
      await tx.update(contacts).set({ lastContactAt: sentAt, updatedAt: sentAt }).where(eq(contacts.id, row.contactId));
    }
    if (row.leadId) {
      await tx
        .update(leads)
        .set({ firstResponseAt: sentAt, updatedAt: sentAt })
        .where(and(eq(leads.id, row.leadId), isNull(leads.firstResponseAt)));
    }
  });
  return { messageId: row.id, status: "envoye" };
}

/**
 * Livraison d'un message déjà en base (validé, en échec, ou abandonné en file) :
 * opposition revérifiée (la personne a pu se désinscrire entre-temps), coupe-circuit,
 * simulation, prise en charge atomique, puis appel au fournisseur.
 *
 * `enforceAgentSwitch` : faux pour un message validé par un humain (sa décision prime sur
 * l'interrupteur de l'agent et le plafond IA — un envoi ne coûte aucun appel IA), mais la
 * simulation reste respectée dans tous les cas.
 */
async function deliverExisting(
  deps: MessagingDeps,
  row: Message,
  agent: AgentKey | null,
  claimable: MessageStatus[],
  enforceAgentSwitch: boolean,
): Promise<SendOutcome> {
  const { db } = deps;
  const now = deps.now();
  const condition = claimCondition(row.id, claimable, now);

  if (!row.recipient) {
    return transition(db, row.id, condition, {
      status: "bloque",
      statusDetail: BLOCK_REASONS.destinataireAbsent,
      updatedAt: now,
    });
  }
  const contact = row.contactId ? await findContact(db, row.contactId) : null;
  if (await isContactOpposed(db, contact, row.channel, row.recipient)) {
    return transition(db, row.id, condition, { status: "bloque", statusDetail: BLOCK_REASONS.opposition, updatedAt: now });
  }
  const mode = await resolveMode(deps, agent, now);
  if (enforceAgentSwitch && !mode.canRun) {
    return transition(db, row.id, condition, { status: "bloque", statusDetail: BLOCK_REASONS.agentArrete, updatedAt: now });
  }
  if (mode.simulation) {
    return transition(db, row.id, condition, { status: "simule", statusDetail: null, updatedAt: now });
  }

  const company = await getSetting(db, "societe");
  const content = finalizeContent(row, company, env().APP_URL);
  const claimed = await db
    .update(messages)
    .set({ status: "en_file", content, statusDetail: null, updatedAt: now })
    .where(condition)
    .returning();
  if (claimed.length === 0) {
    const current = await findMessageById(db, row.id);
    if (!current) throw new Error(`Message introuvable : ${row.id}`);
    return outcomeOf(current);
  }
  return callProvider(deps, claimed[0], company);
}

/** Étape 1 : un message existe déjà pour cette clé. */
async function resumeExisting(deps: MessagingDeps, row: Message, agent: AgentKey | null): Promise<SendOutcome> {
  if (row.status === "echec" || (row.status === "en_file" && isLeaseExpired(row, deps.now()))) {
    // Un message issu de la file de validation reste régi par la décision humaine.
    return deliverExisting(deps, row, agent, ["echec"], row.approvalId === null);
  }
  return outcomeOf(row);
}

/** Conflit sur la clé d'idempotence (envoi concurrent) : on relit et on suit l'étape 1. */
async function resumeAfterConflict(deps: MessagingDeps, key: string, agent: AgentKey | null): Promise<SendOutcome> {
  const existing = await findMessageByKey(deps.db, key);
  if (!existing) throw new Error("Conflit d'idempotence inattendu : message introuvable.");
  return resumeExisting(deps, existing, agent);
}

// ---------------------------------------------------------------------------
// API publique
// ---------------------------------------------------------------------------

export async function sendTemplatedMessage(deps: MessagingDeps, rawInput: SendTemplatedInput): Promise<SendOutcome> {
  const input = SendTemplatedInputSchema.parse(rawInput);
  const { db } = deps;

  // 1. Idempotence
  const existing = await findMessageByKey(db, input.idempotencyKey);
  if (existing) return resumeExisting(deps, existing, input.agent);

  // 2. Modèle
  const template = await findTemplate(db, input.templateKey, input.channel);
  if (!template) throw new TemplateNotFoundError(input.templateKey, input.channel);

  // 3. Contact, lead, destinataire
  const contact = await findContact(db, input.contactId);
  if (!contact) throw new Error(`Contact introuvable : ${input.contactId}`);
  const lead = input.leadId ? await findLead(db, input.leadId) : null;
  if (input.leadId && !lead) throw new Error(`Lead introuvable : ${input.leadId}`);
  if (lead && lead.contactId !== contact.id) throw new Error("Le lead n'appartient pas à ce contact.");

  const now = deps.now();
  const company = await getSetting(db, "societe");
  const recipient = resolveRecipient(contact, input.channel);
  const { subject, content } = renderContent({
    template,
    input,
    company,
    recipient: recipient.ok ? recipient.value : null,
    appUrl: env().APP_URL,
    now,
  });

  const base = {
    leadId: input.leadId,
    contactId: contact.id,
    direction: "sortant",
    channel: input.channel,
    templateKey: input.templateKey,
    recipient: recipient.value,
    subject,
    content,
    idempotencyKey: input.idempotencyKey,
    sentBy: input.sentBy,
    createdAt: now,
    updatedAt: now,
  } satisfies Partial<typeof messages.$inferInsert>;

  const record = async (values: typeof messages.$inferInsert): Promise<SendOutcome> => {
    const row = await insertMessage(db, values);
    return row ? outcomeOf(row) : resumeAfterConflict(deps, input.idempotencyKey, input.agent);
  };

  if (!recipient.ok) return record({ ...base, status: "bloque", statusDetail: recipient.detail });

  // 4. Garde-fous
  if (await isContactOpposed(db, contact, input.channel, recipient.value)) {
    return record({ ...base, status: "bloque", statusDetail: BLOCK_REASONS.opposition });
  }
  if (!hasLegalBasis(contact, lead, input.purpose)) {
    return record({ ...base, status: "bloque", statusDetail: BLOCK_REASONS.consentementAbsent });
  }
  const mode = await resolveMode(deps, input.agent, now);
  if (!mode.canRun) return record({ ...base, status: "bloque", statusDetail: BLOCK_REASONS.agentArrete });

  // 6. Modèle non pré-approuvé, ou prospection (toujours validée un par un) : file de validation.
  const prospection = input.purpose === "prospection" || isProspectionTemplate(input.templateKey);
  if (!template.approvedAt || prospection) {
    const outcome = await db.transaction(async (tx) => {
      const row = await insertMessage(tx, { ...base, status: "en_attente_validation" });
      if (!row) return null;
      const [approval] = await tx
        .insert(approvals)
        .values({
          type: prospection ? "email_prospection" : "message",
          objectType: "message",
          objectId: row.id,
          leadId: input.leadId,
          summary: approvalSummary(input.templateKey, input.channel, contact),
          preview: {
            channel: input.channel,
            templateKey: input.templateKey,
            subject,
            content,
            purpose: input.purpose,
            recipientMasked: maskRecipient(input.channel, recipient.value),
          },
          proposedBy: input.sentBy,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      await tx.update(messages).set({ approvalId: approval.id, updatedAt: now }).where(eq(messages.id, row.id));
      return { messageId: row.id, status: "en_attente_validation", approvalId: approval.id } satisfies SendOutcome;
    });
    return outcome ?? resumeAfterConflict(deps, input.idempotencyKey, input.agent);
  }

  // 7. Simulation : écrit en base, n'envoie rien.
  if (mode.simulation) return record({ ...base, status: "simule" });

  // 8. Envoi réel.
  const queued = await insertMessage(db, { ...base, status: "en_file" });
  if (!queued) return resumeAfterConflict(deps, input.idempotencyKey, input.agent);
  return callProvider(deps, queued, company);
}

const SendApprovedSchema = z.object({ messageId: z.uuid(), approverId: z.string().trim().min(1).max(100) });

/**
 * Envoi d'un message validé dans la file « À valider ». N'envoie JAMAIS si la validation n'est
 * pas `valide` ou `modifie`. Refus ou annulation => message `bloque` / `validation_refusee`.
 * `approverId` : personne qui a validé (traçabilité ; la décision elle-même est dans `approvals`).
 */
export async function sendApprovedMessage(
  deps: MessagingDeps,
  p: { messageId: string; approverId: string },
): Promise<SendOutcome> {
  const input = SendApprovedSchema.parse(p);
  const { db } = deps;
  const row = await findMessageById(db, input.messageId);
  if (!row) throw new Error(`Message introuvable : ${input.messageId}`);
  if (!row.approvalId) throw new ApprovalNotGrantedError("Ce message n'a pas de demande de validation.");
  const [approval] = await db.select().from(approvals).where(eq(approvals.id, row.approvalId)).limit(1);
  if (!approval) throw new ApprovalNotGrantedError("Demande de validation introuvable.");

  if (approval.status === "refuse" || approval.status === "annule") {
    if (row.status !== "en_attente_validation") return outcomeOf(row);
    return transition(
      db,
      row.id,
      and(eq(messages.id, row.id), eq(messages.status, "en_attente_validation")),
      { status: "bloque", statusDetail: BLOCK_REASONS.validationRefusee, updatedAt: deps.now() },
    );
  }
  if (approval.status !== "valide" && approval.status !== "modifie") {
    throw new ApprovalNotGrantedError("La validation de ce message n'a pas encore été accordée.");
  }

  const agent = asAgentKey(row.sentBy);
  if (
    row.status === "en_attente_validation" ||
    row.status === "echec" ||
    (row.status === "en_file" && isLeaseExpired(row, deps.now()))
  ) {
    return deliverExisting(deps, row, agent, ["en_attente_validation", "echec"], false);
  }
  return outcomeOf(row);
}
