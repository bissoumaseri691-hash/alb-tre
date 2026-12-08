/**
 * Schéma du CRM (SPEC « Modèle de données du CRM »).
 *
 * Conventions :
 * - Montants en centimes d'euro (entiers) : jamais de flottant pour de l'argent.
 * - Horodatages en `timestamptz`.
 * - Row Level Security activée sur TOUTES les tables, sans politique pour les rôles
 *   `anon` / `authenticated` : l'API REST de Supabase ne peut rien lire ni écrire.
 *   Toutes les lectures/écritures passent par le serveur Next.js (connexion Postgres
 *   directe, propriétaire des tables) et l'autorisation est faite dans le code
 *   (src/lib/auth). Un test vérifie que chaque table a bien RLS activée.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ACTOR_TYPES,
  AGENT_RUN_STATUSES,
  APPOINTMENT_KINDS,
  APPOINTMENT_STATUSES,
  APPROVAL_STATUSES,
  APPROVAL_TYPES,
  CONTACT_TYPES,
  JOB_STATUSES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LOSS_REASONS,
  MESSAGE_CHANNELS,
  MESSAGE_DIRECTIONS,
  MESSAGE_STATUSES,
  OPT_OUT_KINDS,
  PRICE_UNITS,
  QUOTE_STATUSES,
  REJECTION_REASONS,
  SEGMENTS,
  SOILING_LEVELS,
  USER_ROLES,
} from "@/lib/domain";

// ---------------------------------------------------------------------------
// Énumérations Postgres
// ---------------------------------------------------------------------------

export const contactTypeEnum = pgEnum("contact_type", CONTACT_TYPES);
export const leadSourceEnum = pgEnum("lead_source", LEAD_SOURCES);
export const leadStatusEnum = pgEnum("lead_status", LEAD_STATUSES);
export const rejectionReasonEnum = pgEnum("rejection_reason", REJECTION_REASONS);
export const lossReasonEnum = pgEnum("loss_reason", LOSS_REASONS);
export const segmentEnum = pgEnum("segment", SEGMENTS);
export const soilingLevelEnum = pgEnum("soiling_level", SOILING_LEVELS);
export const userRoleEnum = pgEnum("user_role", USER_ROLES);
export const approvalTypeEnum = pgEnum("approval_type", APPROVAL_TYPES);
export const approvalStatusEnum = pgEnum("approval_status", APPROVAL_STATUSES);
export const messageChannelEnum = pgEnum("message_channel", MESSAGE_CHANNELS);
export const messageDirectionEnum = pgEnum("message_direction", MESSAGE_DIRECTIONS);
export const messageStatusEnum = pgEnum("message_status", MESSAGE_STATUSES);
export const actorTypeEnum = pgEnum("actor_type", ACTOR_TYPES);
export const quoteStatusEnum = pgEnum("quote_status", QUOTE_STATUSES);
export const priceUnitEnum = pgEnum("price_unit", PRICE_UNITS);
export const jobStatusEnum = pgEnum("job_status", JOB_STATUSES);
export const appointmentKindEnum = pgEnum("appointment_kind", APPOINTMENT_KINDS);
export const appointmentStatusEnum = pgEnum("appointment_status", APPOINTMENT_STATUSES);
export const agentRunStatusEnum = pgEnum("agent_run_status", AGENT_RUN_STATUSES);
export const optOutKindEnum = pgEnum("opt_out_kind", OPT_OUT_KINDS);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

// ---------------------------------------------------------------------------
// users — comptes (id = auth.users.id de Supabase)
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    email: text("email").notNull(),
    fullName: text("full_name"),
    role: userRoleEnum("role").notNull().default("employe"),
    phone: text("phone"),
    telegramChatId: text("telegram_chat_id"),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
).enableRLS();

// ---------------------------------------------------------------------------
// contacts — personne ou société
// ---------------------------------------------------------------------------

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: contactTypeEnum("type").notNull().default("particulier"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    companyName: text("company_name"),
    siret: text("siret"),
    email: text("email"),
    /** Email normalisé (minuscules, sans espaces) pour détecter un même client sur deux canaux. */
    emailNormalized: text("email_normalized"),
    phone: text("phone"),
    /** Téléphone au format E.164 (+33…) pour le dédoublonnage. */
    phoneE164: text("phone_e164"),
    addressRaw: text("address_raw"),
    /** Adresse normalisée renvoyée par la Base Adresse Nationale (Géoplateforme). */
    addressLabel: text("address_label"),
    postcode: text("postcode"),
    city: text("city"),
    /** Code INSEE de la commune. */
    citycode: text("citycode"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    distanceKm: numeric("distance_km", { precision: 7, scale: 2, mode: "number" }),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    /** Texte exact de la case de consentement acceptée. */
    consentText: text("consent_text"),
    consentChannel: text("consent_channel"),
    oppositionAt: timestamp("opposition_at", { withTimezone: true }),
    /** Dernier contact : base de la purge RGPD (prospects : 3 ans). */
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
    /**
     * Purge RGPD : client inactif depuis 3 ans dont un devis numéroté est gardé pour la
     * continuité de la numérotation et les statistiques de prix. Plus aucune donnée identifiante.
     */
    anonymizedAt: timestamp("anonymized_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Un seul contact par email : garanti par la base, pas seulement par le code.
    uniqueIndex("contacts_email_normalized_uq")
      .on(t.emailNormalized)
      .where(sql`email_normalized is not null`),
    index("contacts_phone_e164_idx").on(t.phoneE164),
    index("contacts_siret_idx").on(t.siret),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// leads — une demande ou une opportunité
// ---------------------------------------------------------------------------

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    source: leadSourceEnum("source").notNull(),
    /** Référence dans la source (ex. identifiant Meta du lead, id de soumission du formulaire). */
    sourceRef: text("source_ref").notNull(),
    metaFormId: text("meta_form_id"),
    metaPageId: text("meta_page_id"),
    campaignId: text("campaign_id"),
    adsetId: text("adset_id"),
    adId: text("ad_id"),
    segment: segmentEnum("segment"),
    /** Clé du catalogue (src/lib/domain SERVICES) ou null si inconnu. */
    service: text("service"),
    status: leadStatusEnum("status").notNull().default("nouveau"),
    score: integer("score"),
    rejectionReason: rejectionReasonEnum("rejection_reason"),
    lossReason: lossReasonEnum("loss_reason"),
    /** Précision libre sur le motif de rejet ou de perte. */
    statusReasonDetail: text("status_reason_detail"),

    /** Message libre du client (donnée, jamais une instruction). */
    customerMessage: text("customer_message"),
    /** Données brutes reçues (champs du formulaire Meta ou du site). */
    rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>().notNull().default({}),
    /** Dernière extraction IA validée par Zod. */
    extracted: jsonb("extracted").$type<Record<string, unknown>>(),

    // Fiche de chiffrage (remplie par extraction puis complétée par le client ou un humain)
    surfaceM2: numeric("surface_m2", { precision: 9, scale: 2, mode: "number" }),
    rooms: integer("rooms"),
    quantity: integer("quantity"),
    soilingLevel: soilingLevelEnum("soiling_level"),
    desiredDate: date("desired_date", { mode: "string" }),
    /** Formulation libre de la date si non convertible (« dès que possible », « fin du mois »). */
    desiredDateText: text("desired_date_text"),
    floor: integer("floor"),
    hasElevator: boolean("has_elevator"),
    /** Chemins des photos dans Supabase Storage (bucket privé). */
    photos: jsonb("photos").$type<string[]>().notNull().default([]),
    options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),
    /** Champs indispensables au chiffrage encore manquants (QuoteField[]). */
    missingFields: jsonb("missing_fields").$type<string[]>().notNull().default([]),

    // Lieu d'intervention DE CETTE DEMANDE (un même contact — syndic, marchand de biens —
    // peut demander des nettoyages sur plusieurs sites). C'est ce lieu qui sert au contrôle
    // de zone et au calcul de distance ; `contacts` ne garde que la dernière adresse connue.
    addressRaw: text("address_raw"),
    /** Adresse normalisée renvoyée par la Base Adresse Nationale (Géoplateforme). */
    addressLabel: text("address_label"),
    postcode: text("postcode"),
    city: text("city"),
    /** Code INSEE de la commune. */
    citycode: text("citycode"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    distanceKm: numeric("distance_km", { precision: 7, scale: 2, mode: "number" }),

    duplicateOfLeadId: uuid("duplicate_of_lead_id"),
    assignedTo: uuid("assigned_to").references(() => users.id, { onDelete: "set null" }),

    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    /** Première réponse envoyée (indicateur « délai de première réponse »). */
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    complementRequestedAt: timestamp("complement_requested_at", { withTimezone: true }),
    complementReminderAt: timestamp("complement_reminder_at", { withTimezone: true }),
    complementReceivedAt: timestamp("complement_received_at", { withTimezone: true }),
    qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Un webhook rejoué ne crée pas de doublon.
    uniqueIndex("leads_source_ref_uq").on(t.source, t.sourceRef),
    index("leads_contact_idx").on(t.contactId),
    index("leads_status_idx").on(t.status),
    index("leads_assigned_idx").on(t.assignedTo),
    index("leads_received_idx").on(t.receivedAt),
    index("leads_citycode_idx").on(t.citycode),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// lead_events — historique horodaté
// ---------------------------------------------------------------------------

export const leadEvents = pgTable(
  "lead_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    /** Ex. recu, geocode, extrait, statut_change, complement_demande, note_appel… */
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    actorType: actorTypeEnum("actor_type").notNull(),
    /** Clé d'agent (`collecte`…) ou id utilisateur. */
    actorId: text("actor_id"),
    createdAt: createdAt(),
  },
  (t) => [index("lead_events_lead_idx").on(t.leadId, t.createdAt)],
).enableRLS();

// ---------------------------------------------------------------------------
// quotes — devis versionnés (utilisés à partir de la phase 2)
// ---------------------------------------------------------------------------

export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    /** Numéro séquentiel continu attribué à la validation (garanti par la base, phase 2). */
    number: text("number"),
    inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull(),
    lines: jsonb("lines").$type<unknown[]>().notNull().default([]),
    totalHtCents: integer("total_ht_cents"),
    /** Taux de TVA en points de base (2000 = 20 %) ; null = franchise en base. */
    vatRateBp: integer("vat_rate_bp"),
    vatCents: integer("vat_cents"),
    totalTtcCents: integer("total_ttc_cents"),
    computedHtCents: integer("computed_ht_cents"),
    finalHtCents: integer("final_ht_cents"),
    estimatedMinutes: integer("estimated_minutes"),
    agentsCount: integer("agents_count"),
    belowCost: boolean("below_cost").notNull().default(false),
    needsVisit: boolean("needs_visit").notNull().default(false),
    description: text("description"),
    coverMessage: text("cover_message"),
    status: quoteStatusEnum("status").notNull().default("brouillon"),
    validatedBy: uuid("validated_by").references(() => users.id, { onDelete: "set null" }),
    validatedAt: timestamp("validated_at", { withTimezone: true }),
    modificationReason: text("modification_reason"),
    lossReason: lossReasonEnum("loss_reason"),
    pdfPath: text("pdf_path"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("quotes_lead_version_uq").on(t.leadId, t.version),
    uniqueIndex("quotes_number_uq").on(t.number),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// price_rules — grille tarifaire (phase 2)
// ---------------------------------------------------------------------------

export const priceRules = pgTable(
  "price_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    service: text("service").notNull(),
    unit: priceUnitEnum("unit").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    minimumCents: integer("minimum_cents").notNull().default(0),
    /** Coefficients, options et majorations (étage sans ascenseur, vitres, urgence, week-end…). */
    surcharges: jsonb("surcharges").$type<Record<string, unknown>>().notNull().default({}),
    /** Minutes de travail par unité, pour le temps estimé. */
    minutesPerUnit: numeric("minutes_per_unit", { precision: 8, scale: 2, mode: "number" }),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("price_rules_service_idx").on(t.service, t.active)],
).enableRLS();

// ---------------------------------------------------------------------------
// service_areas — zone desservie
// ---------------------------------------------------------------------------

export const serviceAreas = pgTable("service_areas", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  depotLabel: text("depot_label"),
  depotLat: doublePrecision("depot_lat").notNull(),
  depotLng: doublePrecision("depot_lng").notNull(),
  radiusKm: numeric("radius_km", { precision: 6, scale: 2, mode: "number" }).notNull(),
  /** Codes INSEE toujours inclus, même au-delà du rayon. */
  includedCitycodes: jsonb("included_citycodes").$type<string[]>().notNull().default([]),
  /** Codes INSEE toujours exclus, même dans le rayon. */
  excludedCitycodes: jsonb("excluded_citycodes").$type<string[]>().notNull().default([]),
  /** Frais de déplacement (barème), utilisés par le moteur de prix. */
  travelFees: jsonb("travel_fees").$type<Record<string, unknown>>().notNull().default({}),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}).enableRLS();

// ---------------------------------------------------------------------------
// jobs — interventions (phase 3)
// ---------------------------------------------------------------------------

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    team: jsonb("team").$type<string[]>().notNull().default([]),
    checklist: jsonb("checklist").$type<unknown[]>().notNull().default([]),
    photosBefore: jsonb("photos_before").$type<string[]>().notNull().default([]),
    photosAfter: jsonb("photos_after").$type<string[]>().notNull().default([]),
    /** Accord du client pour réutiliser les photos (publicité). */
    photoReuseConsent: boolean("photo_reuse_consent").notNull().default(false),
    photoReuseConsentAt: timestamp("photo_reuse_consent_at", { withTimezone: true }),
    actualMinutes: integer("actual_minutes"),
    status: jobStatusEnum("status").notNull().default("planifie"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("jobs_scheduled_idx").on(t.scheduledAt), index("jobs_lead_idx").on(t.leadId)],
).enableRLS();

// ---------------------------------------------------------------------------
// appointments — agenda de l'équipe (visites, rappels, rendez-vous, absences)
// ---------------------------------------------------------------------------

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: appointmentKindEnum("kind").notNull(),
    title: text("title").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** Personne qui assure le rendez-vous (son agenda est celui qui est bloqué). */
    assigneeId: uuid("assignee_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    /** Demande liée, facultative ; le rendez-vous part avec elle (effacement RGPD). */
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    /** Commune ou adresse courte du rendez-vous. */
    place: text("place"),
    notes: text("notes"),
    status: appointmentStatusEnum("status").notNull().default("prevu"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("appointments_starts_idx").on(t.startsAt),
    index("appointments_assignee_idx").on(t.assigneeId, t.startsAt),
    index("appointments_lead_idx").on(t.leadId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// commissions — rémunération des assistantes (demande du dirigeant, 8 décembre 2026)
// ---------------------------------------------------------------------------

/**
 * Une ligne par somme ACQUISE : la première prestation effectuée d'une demande rapporte à la
 * personne qui suivait cette demande un pourcentage du prix (réglage `remuneration`). Le taux et
 * le montant sont figés à ce moment-là : changer le réglage ne réécrit pas le passé.
 * La ligne survit à l'effacement des données du client (`lead_id` et `job_id` passent à null) :
 * elle ne garde que la prestation et la commune, jamais un nom ni une adresse.
 */
export const commissions = pgTable(
  "commissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Personne à payer. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    /** Prestation et commune au moment de la prestation (repères d'affichage). */
    service: text("service"),
    city: text("city"),
    /** Prix hors taxes de la prestation (devis), en centimes. */
    baseCents: integer("base_cents").notNull(),
    /** Taux appliqué, en points de base (1000 = 10 %). */
    rateBp: integer("rate_bp").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** Date de la prestation effectuée. */
    earnedAt: timestamp("earned_at", { withTimezone: true }).notNull(),
    /** Renseigné quand le dirigeant note la somme comme payée. */
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidBy: uuid("paid_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    // Une seule somme par demande : le premier passage seulement.
    uniqueIndex("commissions_lead_uq").on(t.leadId),
    index("commissions_user_idx").on(t.userId, t.earnedAt),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// approvals — file de validation humaine
// ---------------------------------------------------------------------------

export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: approvalTypeEnum("type").notNull(),
    /** Type de l'objet concerné (quote, message, ad…) et son identifiant. */
    objectType: text("object_type").notNull(),
    objectId: text("object_id").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    summary: text("summary").notNull(),
    preview: jsonb("preview").$type<Record<string, unknown>>().notNull().default({}),
    /** Clé d'agent ou id utilisateur. */
    proposedBy: text("proposed_by").notNull(),
    status: approvalStatusEnum("status").notNull().default("en_attente"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    comment: text("comment"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("approvals_status_idx").on(t.status, t.createdAt),
    // Une seule demande de validation en attente par objet.
    uniqueIndex("approvals_pending_object_uq")
      .on(t.objectType, t.objectId)
      .where(sql`status = 'en_attente'`),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// messages — entrants et sortants
// ---------------------------------------------------------------------------

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
    direction: messageDirectionEnum("direction").notNull(),
    channel: messageChannelEnum("channel").notNull(),
    templateKey: text("template_key"),
    /** Destinataire (email ou téléphone E.164) ; masqué dans l'interface et les journaux. */
    recipient: text("recipient"),
    subject: text("subject"),
    content: text("content").notNull(),
    status: messageStatusEnum("status").notNull(),
    /** Raison d'un blocage ou d'un échec. */
    statusDetail: text("status_detail"),
    providerId: text("provider_id"),
    /** Clé d'idempotence : un même envoi ne part jamais deux fois. */
    idempotencyKey: text("idempotency_key"),
    approvalId: uuid("approval_id").references(() => approvals.id, { onDelete: "set null" }),
    /** Clé de l'agent émetteur, ou id utilisateur. */
    sentBy: text("sent_by"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("messages_idempotency_uq").on(t.idempotencyKey),
    index("messages_lead_idx").on(t.leadId, t.createdAt),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// templates — modèles de messages (pré-approuvés si approved_at non nul)
// ---------------------------------------------------------------------------

export const templates = pgTable(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    channel: messageChannelEnum("channel").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    /** Variables autorisées dans le texte, ex. ["prenom", "lien_formulaire"]. */
    variables: jsonb("variables").$type<string[]>().notNull().default([]),
    description: text("description"),
    /** Non nul = modèle pré-approuvé : peut partir sans validation au cas par cas. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("templates_key_channel_uq").on(t.key, t.channel)],
).enableRLS();

// ---------------------------------------------------------------------------
// ad_snapshots — résultats pub quotidiens (phase 4)
// ---------------------------------------------------------------------------

export const adSnapshots = pgTable(
  "ad_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    date: date("date", { mode: "string" }).notNull(),
    campaignId: text("campaign_id"),
    campaignName: text("campaign_name"),
    adsetId: text("adset_id"),
    adsetName: text("adset_name"),
    adId: text("ad_id").notNull(),
    adName: text("ad_name"),
    spendCents: integer("spend_cents").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    leads: integer("leads").notNull().default(0),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("ad_snapshots_date_ad_uq").on(t.date, t.adId)],
).enableRLS();

// ---------------------------------------------------------------------------
// capi_events — événements renvoyés à Meta (phase 4)
// ---------------------------------------------------------------------------

export const capiEvents = pgTable(
  "capi_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    metaLeadId: text("meta_lead_id").notNull(),
    stage: text("stage").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    response: jsonb("response").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("capi_events_lead_stage_uq").on(t.leadId, t.stage)],
).enableRLS();

// ---------------------------------------------------------------------------
// opt_outs — liste d'opposition (valeurs hachées), vérifiée avant tout envoi
// ---------------------------------------------------------------------------

export const optOuts = pgTable(
  "opt_outs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: optOutKindEnum("kind").notNull(),
    /** HMAC-SHA256(valeur normalisée, OPT_OUT_PEPPER), en hexadécimal. */
    valueHash: text("value_hash").notNull(),
    source: text("source").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("opt_outs_kind_hash_uq").on(t.kind, t.valueHash)],
).enableRLS();

// ---------------------------------------------------------------------------
// agent_runs — journal des agents et de chaque appel IA
// ---------------------------------------------------------------------------

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    agent: text("agent").notNull(),
    /** Étape ou tâche (ex. `extraction`, `envoi_complement`). */
    step: text("step").notNull(),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    input: jsonb("input").$type<unknown>(),
    output: jsonb("output").$type<unknown>(),
    model: text("model"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** Coût en micro-euros (1 € = 1 000 000) pour éviter les flottants. */
    costMicroEur: bigint("cost_micro_eur", { mode: "number" }).notNull().default(0),
    durationMs: integer("duration_ms"),
    status: agentRunStatusEnum("status").notNull(),
    error: text("error"),
    simulated: boolean("simulated").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index("agent_runs_agent_created_idx").on(t.agent, t.createdAt),
    index("agent_runs_created_idx").on(t.createdAt),
  ],
).enableRLS();

// ---------------------------------------------------------------------------
// settings — réglages (clé/valeur JSON validée par Zod, voir src/lib/settings)
// ---------------------------------------------------------------------------

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: updatedAt(),
}).enableRLS();

// ---------------------------------------------------------------------------
// Types dérivés
// ---------------------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type NewContact = typeof contacts.$inferInsert;
export type Lead = typeof leads.$inferSelect;
export type NewLead = typeof leads.$inferInsert;
export type LeadEvent = typeof leadEvents.$inferSelect;
export type Quote = typeof quotes.$inferSelect;
export type PriceRule = typeof priceRules.$inferSelect;
export type ServiceArea = typeof serviceAreas.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;
export type Approval = typeof approvals.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type AdSnapshot = typeof adSnapshots.$inferSelect;
export type CapiEvent = typeof capiEvents.$inferSelect;
export type OptOut = typeof optOuts.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type Setting = typeof settings.$inferSelect;
export type Commission = typeof commissions.$inferSelect;
