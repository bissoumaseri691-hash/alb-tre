/**
 * Contrats entre modules (intégration).
 *
 * Deux niveaux de vérification :
 * - au typage (`pnpm typecheck`) : chaque export public est comparé à la signature exacte
 *   du contrat. Si un module change une signature, ce fichier ne compile plus ;
 * - à l'exécution (`pnpm test`) : chaque barrel `src/lib/<module>/index.ts` expose bien
 *   les valeurs promises.
 *
 * Règle : une implémentation peut être PLUS permissive que le contrat (paramètres
 * optionnels en plus, champs de retour en plus), jamais plus stricte.
 */
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { Db, DbOrTx } from "@/db/types";
import type { Contact, Lead, LeadEvent, Message, Quote, ServiceArea, User } from "@/db/schema";
import type {
  ActorType,
  AgentKey,
  AgentRunStatus,
  LeadSource,
  LeadStatus,
  LossReason,
  MessageStatus,
  OptOutKind,
  RejectionReason,
  Segment,
  UserRole,
} from "@/lib/domain";
import type { IncomingLead } from "@/lib/crm/types";
import type * as Ai from "@/lib/ai";
import type * as Agents from "@/lib/agents";
import type * as Geo from "@/lib/geo";
import type * as Crm from "@/lib/crm";
import type * as Messaging from "@/lib/messaging";
import type * as Notify from "@/lib/notify";
import type * as Auth from "@/lib/auth";
import type * as Meta from "@/lib/meta";
import type * as Storage from "@/lib/storage";

// ---------------------------------------------------------------------------
// Outils de typage
// ---------------------------------------------------------------------------

/** Vrai si A est assignable à B (sans distribution sur les unions). */
type Assignable<A, B> = [A] extends [B] ? true : false;
/** Vrai si A et B sont mutuellement assignables. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
/** Ne compile que si `T` vaut `true`. */
function assertType<T extends true>(): T | void {}

// ---------------------------------------------------------------------------
// [ai]
// ---------------------------------------------------------------------------
type CLlmRequest = {
  model: string;
  system: string;
  userContent: string;
  maxTokens: number;
  jsonSchema: Record<string, unknown>;
};
type CLlmResponse = { text: string; model: string; inputTokens: number; outputTokens: number };
interface CLlmClient {
  complete(req: CLlmRequest): Promise<CLlmResponse>;
}
type CStructuredCallParams<T> = {
  agent: AgentKey;
  step: string;
  leadId?: string | null;
  model: string;
  system: string;
  userContent: string;
  schema: z.ZodType<T>;
  maxTokens?: number;
  logInput?: unknown;
};
type CStructuredCallResult<T> =
  | { ok: true; data: T; runId: string; attempts: number }
  | { ok: false; reason: "sortie_invalide" | "plafond_ia_atteint" | "agent_arrete"; message: string; runId?: string };

assertType<Assignable<CLlmRequest, Ai.LlmRequest>>();
assertType<Assignable<Ai.LlmResponse, CLlmResponse>>();
assertType<Assignable<CLlmResponse, Ai.LlmResponse>>();
assertType<Assignable<CLlmClient, Ai.LlmClient>>();
assertType<Assignable<Ai.LlmClient, CLlmClient>>();
assertType<Assignable<CStructuredCallParams<{ a: string }>, Ai.StructuredCallParams<{ a: string }>>>();
assertType<Same<Ai.StructuredCallResult<{ a: string }>, CStructuredCallResult<{ a: string }>>>();
assertType<Assignable<typeof Ai.createAnthropicLlmClient, (opts?: { apiKey?: string }) => CLlmClient>>();
assertType<
  Assignable<
    typeof Ai.createFakeLlmClient,
    (responses: Array<string | ((req: CLlmRequest) => string)>) => CLlmClient & { calls: CLlmRequest[] }
  >
>();
assertType<
  Assignable<
    typeof Ai.callStructured,
    <T>(
      deps: { db: DbOrTx; llm: CLlmClient; now?: () => Date },
      params: CStructuredCallParams<T>,
    ) => Promise<CStructuredCallResult<T>>
  >
>();
assertType<
  Assignable<
    typeof Ai.computeCostMicroEur,
    (
      usage: { inputTokens: number; outputTokens: number },
      price: { entreeUsdParMtok: number; sortieUsdParMtok: number },
      usdEur: number,
    ) => number
  >
>();
assertType<Assignable<typeof Ai.monthlyAiCostMicroEur, (db: DbOrTx, now: Date) => Promise<number>>>();

// ---------------------------------------------------------------------------
// [agents-control]
// ---------------------------------------------------------------------------
type CAgentControl = {
  agent: AgentKey;
  enabled: boolean;
  simulation: boolean;
  critical: boolean;
  aiBudgetExceeded: boolean;
  canRun: boolean;
  reason?: string;
};
type CAgentRunRow = {
  agent: string;
  step: string;
  leadId?: string | null;
  input?: unknown;
  output?: unknown;
  model?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costMicroEur?: number;
  durationMs?: number | null;
  status: AgentRunStatus;
  error?: string | null;
  simulated?: boolean;
};
assertType<Assignable<Agents.AgentControl, CAgentControl>>();
assertType<
  Assignable<typeof Agents.getAgentControl, (db: DbOrTx, agent: AgentKey, now?: Date) => Promise<CAgentControl>>
>();
assertType<Assignable<typeof Agents.logAgentRun, (db: DbOrTx, row: CAgentRunRow) => Promise<string>>>();

// ---------------------------------------------------------------------------
// [geo]
// ---------------------------------------------------------------------------
type CGeoPoint = { lat: number; lng: number };
type CGeocodeResult = CGeoPoint & {
  label: string;
  postcode: string | null;
  city: string | null;
  citycode: string | null;
  score: number;
  type: string;
};
type CGeocodeQuery = { address?: string | null; postcode?: string | null; city?: string | null };
interface CGeocoder {
  geocode(q: CGeocodeQuery): Promise<CGeocodeResult | null>;
}
type CZoneVerdict = {
  inZone: boolean;
  distanceKm: number;
  rule: "rayon" | "hors_rayon" | "commune_incluse" | "commune_exclue";
};
assertType<Same<Geo.GeoPoint, CGeoPoint>>();
assertType<Same<Geo.GeocodeResult, CGeocodeResult>>();
assertType<Assignable<Geo.Geocoder, CGeocoder>>();
assertType<Assignable<CGeocoder, Geo.Geocoder>>();
assertType<Assignable<Geo.ZoneVerdict, CZoneVerdict>>();
assertType<
  Assignable<typeof Geo.createGeoplateformeGeocoder, (opts?: { fetch?: typeof fetch; minScore?: number }) => CGeocoder>
>();
assertType<
  Assignable<typeof Geo.createFakeGeocoder, (resolve: (q: CGeocodeQuery) => CGeocodeResult | null) => CGeocoder>
>();
assertType<Assignable<typeof Geo.haversineKm, (a: CGeoPoint, b: CGeoPoint) => number>>();
assertType<
  Assignable<
    typeof Geo.evaluateZone,
    (
      point: CGeoPoint & { citycode?: string | null },
      area: Pick<ServiceArea, "depotLat" | "depotLng" | "radiusKm" | "includedCitycodes" | "excludedCitycodes">,
    ) => CZoneVerdict
  >
>();
assertType<Assignable<typeof Geo.getActiveServiceArea, (db: DbOrTx) => Promise<ServiceArea>>>();
assertType<Assignable<typeof Geo.seedDefaultServiceArea, (db: DbOrTx) => Promise<void>>>();

// ---------------------------------------------------------------------------
// [crm]
// ---------------------------------------------------------------------------
type CIngestResult =
  | { created: true; lead: Lead; contact: Contact; openDuplicateOf: Lead | null }
  | { created: false; lead: Lead };
type CLeadDetailsPatch = Partial<
  Pick<
    Lead,
    | "service"
    | "segment"
    | "surfaceM2"
    | "rooms"
    | "quantity"
    | "soilingLevel"
    | "desiredDate"
    | "desiredDateText"
    | "floor"
    | "hasElevator"
    | "photos"
    | "options"
    | "missingFields"
    | "extracted"
    | "score"
    | "assignedTo"
    | "addressRaw"
    | "postcode"
    | "city"
  >
>;
type CLocation = {
  addressLabel: string | null;
  postcode: string | null;
  city: string | null;
  citycode: string | null;
  lat: number;
  lng: number;
  distanceKm: number;
};
type CPipelineFilters = {
  source?: LeadSource;
  segment?: Segment;
  assignedTo?: string;
  statuses?: LeadStatus[];
  search?: string;
};
type CPipelineLead = {
  id: string;
  status: LeadStatus;
  source: LeadSource;
  segment: Segment | null;
  service: string | null;
  firstName: string | null;
  city: string | null;
  distanceKm: number | null;
  receivedAt: Date;
  assignedTo: string | null;
  missingFields: string[];
  rejectionReason: RejectionReason | null;
};
type CActor = { actorType: ActorType; actorId?: string | null };

assertType<
  Assignable<
    typeof Crm.findOrCreateContact,
    (
      db: DbOrTx,
      input: IncomingLead["contact"] & { consent: IncomingLead["consent"] },
    ) => Promise<{ contact: Contact; matchedBy: "email" | "phone" | null; created: boolean }>
  >
>();
assertType<Same<Crm.IngestResult, CIngestResult>>();
assertType<Assignable<typeof Crm.ingestIncomingLead, (db: Db, incoming: IncomingLead) => Promise<CIngestResult>>>();
assertType<
  Assignable<
    typeof Crm.recordLeadEvent,
    (
      db: DbOrTx,
      e: { leadId: string; type: string; data?: Record<string, unknown>; actorType: ActorType; actorId?: string | null },
    ) => Promise<void>
  >
>();
assertType<Assignable<typeof Crm.ALLOWED_TRANSITIONS, Record<LeadStatus, readonly LeadStatus[]>>>();
assertType<
  Assignable<typeof Crm.canTransition, (from: LeadStatus, to: LeadStatus, actorType: ActorType) => boolean>
>();
assertType<Assignable<InstanceType<typeof Crm.InvalidTransitionError>, Error>>();
assertType<
  Assignable<
    typeof Crm.changeLeadStatus,
    (
      db: DbOrTx,
      p: {
        leadId: string;
        to: LeadStatus;
        rejectionReason?: RejectionReason;
        lossReason?: LossReason;
        detail?: string | null;
        actorType: ActorType;
        actorId?: string | null;
      },
    ) => Promise<Lead>
  >
>();
assertType<Assignable<CLeadDetailsPatch, Crm.LeadDetailsPatch>>();
assertType<
  Assignable<
    typeof Crm.updateLeadDetails,
    (db: DbOrTx, leadId: string, patch: CLeadDetailsPatch, actor: CActor) => Promise<Lead>
  >
>();
assertType<
  Assignable<typeof Crm.updateContactLocation, (db: DbOrTx, contactId: string, loc: CLocation) => Promise<void>>
>();
// Lieu d'intervention : porté par la demande (un contact peut avoir plusieurs sites).
assertType<Assignable<typeof Crm.updateLeadLocation, (db: DbOrTx, leadId: string, loc: CLocation) => Promise<void>>>();
assertType<
  Assignable<
    typeof Crm.updateLeadLocation,
    (db: DbOrTx, leadId: string, loc: CLocation, actor: CActor) => Promise<void>
  >
>();
assertType<
  Assignable<
    Pick<Lead, "addressRaw" | "addressLabel" | "postcode" | "city" | "citycode" | "lat" | "lng" | "distanceKm">,
    {
      addressRaw: string | null;
      addressLabel: string | null;
      postcode: string | null;
      city: string | null;
      citycode: string | null;
      lat: number | null;
      lng: number | null;
      distanceKm: number | null;
    }
  >
>();
assertType<
  Assignable<typeof Crm.addLeadNote, (db: DbOrTx, leadId: string, note: string, userId: string) => Promise<void>>
>();
assertType<Assignable<CPipelineFilters, Crm.PipelineFilters>>();
assertType<Assignable<Crm.PipelineLead, CPipelineLead>>();
assertType<
  Assignable<typeof Crm.listLeadsForPipeline, (db: DbOrTx, filters: CPipelineFilters) => Promise<CPipelineLead[]>>
>();
assertType<
  Assignable<
    typeof Crm.getLeadDetail,
    (
      db: DbOrTx,
      leadId: string,
    ) => Promise<{
      lead: Lead;
      contact: Contact;
      events: LeadEvent[];
      messages: Message[];
      quotes: Quote[];
      assignee: User | null;
    } | null>
  >
>();

// ---------------------------------------------------------------------------
// [messaging]
// ---------------------------------------------------------------------------
interface CEmailProvider {
  send(m: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    idempotencyKey: string;
    headers?: Record<string, string>;
  }): Promise<{ providerId: string }>;
}
interface CSmsProvider {
  send(m: { to: string; text: string; idempotencyKey: string }): Promise<{ providerId: string }>;
}
type CSendPurpose = "reponse_demande" | "relance" | "prospection" | "avis";
type CSendTemplatedInput = {
  sentBy: string;
  agent: AgentKey | null;
  leadId: string | null;
  contactId: string;
  templateKey: string;
  channel: "email" | "sms";
  variables: Record<string, string>;
  idempotencyKey: string;
  purpose: CSendPurpose;
};
type CSendOutcome = { messageId: string; status: MessageStatus; approvalId?: string; detail?: string };
type CMessagingDeps = { db: Db; email: CEmailProvider; sms: CSmsProvider; now: () => Date };

assertType<Assignable<CEmailProvider, Messaging.EmailProvider>>();
assertType<Assignable<Messaging.EmailProvider, CEmailProvider>>();
assertType<Assignable<CSmsProvider, Messaging.SmsProvider>>();
assertType<Assignable<Messaging.SmsProvider, CSmsProvider>>();
assertType<Assignable<typeof Messaging.createResendEmailProvider, () => CEmailProvider>>();
assertType<Assignable<typeof Messaging.createBrevoSmsProvider, () => CSmsProvider>>();
assertType<
  Assignable<
    typeof Messaging.createFakeEmailProvider,
    () => CEmailProvider & { sent: Array<{ to: string; subject: string; text: string; idempotencyKey: string }> }
  >
>();
assertType<
  Assignable<
    typeof Messaging.createFakeSmsProvider,
    () => CSmsProvider & { sent: Array<{ to: string; text: string; idempotencyKey: string }> }
  >
>();
assertType<Assignable<typeof Messaging.aiDisclosurePrefix, (companyName: string) => string>>();
assertType<Assignable<typeof Messaging.ensureAiDisclosure, (text: string, companyName: string) => string>>();
assertType<
  Assignable<
    typeof Messaging.renderTemplate,
    (body: string, variables: Record<string, string>, allowed: readonly string[]) => string
  >
>();
assertType<Assignable<typeof Messaging.hashOptOutValue, (kind: OptOutKind, value: string) => string>>();
assertType<
  Assignable<
    typeof Messaging.isOptedOut,
    (db: DbOrTx, c: { email?: string | null; phone?: string | null }) => Promise<boolean>
  >
>();
assertType<
  Assignable<
    typeof Messaging.addOptOut,
    (db: DbOrTx, p: { kind: OptOutKind; value: string; source: string }) => Promise<void>
  >
>();
assertType<
  Assignable<
    typeof Messaging.createSignedToken,
    (payload: Record<string, string | number>, ttlSeconds: number, now?: Date) => string
  >
>();
assertType<
  Assignable<typeof Messaging.verifySignedToken, (token: string, now?: Date) => Record<string, string | number> | null>
>();
assertType<
  Assignable<
    typeof Messaging.chooseChannel,
    (
      contact: { email?: string | null; phoneE164?: string | null },
      prefs: { preferred: "sms" | "email"; smsStart: string; smsEnd: string; timezone: string },
      now: Date,
    ) => { channel: "sms" | "email"; notBefore?: Date } | null
  >
>();
assertType<Same<Messaging.SendPurpose, CSendPurpose>>();
assertType<Assignable<CSendTemplatedInput, Messaging.SendTemplatedInput>>();
assertType<Assignable<Messaging.SendOutcome, CSendOutcome>>();
assertType<Assignable<CMessagingDeps, Messaging.MessagingDeps>>();
assertType<
  Assignable<
    typeof Messaging.sendTemplatedMessage,
    (deps: CMessagingDeps, input: CSendTemplatedInput) => Promise<CSendOutcome>
  >
>();
assertType<
  Assignable<
    typeof Messaging.sendApprovedMessage,
    (deps: CMessagingDeps, p: { messageId: string; approverId: string }) => Promise<CSendOutcome>
  >
>();
assertType<Assignable<typeof Messaging.seedDefaultTemplates, (db: DbOrTx) => Promise<void>>>();

// ---------------------------------------------------------------------------
// [notify]
// ---------------------------------------------------------------------------
interface CTelegramClient {
  sendMessage(chatId: string, text: string): Promise<void>;
}
type CInternalNotification = {
  kind:
    | "lead_qualifie"
    | "lead_a_completer"
    | "lead_rejete"
    | "validation_requise"
    | "erreur_agent"
    | "sortie_ia_invalide"
    | "lead_doublon";
  firstName?: string | null;
  service?: string | null;
  amountCents?: number | null;
  path: string;
};
assertType<Assignable<CTelegramClient, Notify.TelegramClient>>();
assertType<Assignable<Notify.TelegramClient, CTelegramClient>>();
assertType<Assignable<typeof Notify.createTelegramClient, () => CTelegramClient>>();
assertType<
  Assignable<
    typeof Notify.createFakeTelegramClient,
    () => CTelegramClient & { sent: Array<{ chatId: string; text: string }> }
  >
>();
assertType<Assignable<CInternalNotification, Notify.InternalNotification>>();
assertType<
  Assignable<
    typeof Notify.formatTelegramMessage,
    (n: CInternalNotification, appUrl: string, opts?: { simulation?: boolean }) => string
  >
>();
assertType<
  Assignable<
    typeof Notify.notifyOwners,
    (
      deps: { db: DbOrTx; telegram: CTelegramClient; appUrl: string },
      n: CInternalNotification,
    ) => Promise<{ sent: number }>
  >
>();

// ---------------------------------------------------------------------------
// [auth]
// ---------------------------------------------------------------------------
type CCurrentUser = { id: string; email: string; role: UserRole; fullName: string | null; aal: "aal1" | "aal2" };
type CPermission =
  | "leads:view_all"
  | "leads:view_assigned"
  | "leads:edit"
  | "leads:assign"
  | "approvals:decide"
  | "settings:edit"
  | "pricing:edit"
  | "agents:toggle"
  | "templates:approve"
  | "ads:decide"
  | "jobs:manage"
  | "contacts:rgpd"
  | "leads:create"
  | "agenda:manage";
assertType<Same<Auth.CurrentUser, CCurrentUser>>();
assertType<Same<Auth.Permission, CPermission>>();
assertType<Assignable<typeof Auth.getCurrentUser, () => Promise<CCurrentUser | null>>>();
assertType<Assignable<typeof Auth.requireUser, () => Promise<CCurrentUser>>>();
assertType<Assignable<typeof Auth.requireOwner, () => Promise<CCurrentUser>>>();
assertType<
  Assignable<typeof Auth.can, (user: Pick<CCurrentUser, "role">, permission: CPermission) => boolean>
>();
assertType<
  Assignable<
    typeof Auth.canAccessLead,
    (user: Pick<CCurrentUser, "id" | "role">, lead: { assignedTo: string | null }) => boolean
  >
>();
assertType<Assignable<typeof Auth.createSupabaseServerClient, () => unknown>>();
assertType<Assignable<typeof Auth.createSupabaseBrowserClient, () => unknown>>();
assertType<Assignable<typeof Auth.createSupabaseAdminClient, () => unknown>>();

// ---------------------------------------------------------------------------
// [meta]
// ---------------------------------------------------------------------------
type CLeadgenChange = {
  leadgenId: string;
  pageId?: string;
  formId?: string;
  adId?: string;
  adgroupId?: string;
  createdTime?: number;
};
type CMetaLead = {
  id: string;
  created_time: string;
  field_data: Array<{ name: string; values: string[] }>;
  ad_id?: string;
  adset_id?: string;
  campaign_id?: string;
  form_id?: string;
  is_organic?: boolean;
  platform?: string;
  custom_disclaimer_responses?: Array<{ checkbox_key: string; is_checked: string | boolean }>;
};
interface CMetaGraphClient {
  fetchLead(leadgenId: string): Promise<CMetaLead>;
}
assertType<Assignable<typeof Meta.verifyMetaSignature, (rawBody: string, signatureHeader: string | null, appSecret: string) => boolean>>();
assertType<Assignable<Meta.LeadgenChange, CLeadgenChange>>();
assertType<Assignable<typeof Meta.parseLeadgenWebhook, (body: unknown) => CLeadgenChange[]>>();
assertType<Assignable<CMetaLead, Meta.MetaLead>>();
assertType<Assignable<Meta.MetaLead, CMetaLead>>();
assertType<Assignable<Meta.MetaGraphClient, CMetaGraphClient>>();
assertType<Assignable<CMetaGraphClient, Meta.MetaGraphClient>>();
assertType<
  Assignable<
    typeof Meta.createMetaGraphClient,
    (opts?: { fetch?: typeof fetch; version?: string; accessToken?: string }) => CMetaGraphClient
  >
>();
assertType<Assignable<typeof Meta.createFakeMetaGraphClient, (leads: Record<string, CMetaLead>) => CMetaGraphClient>>();
assertType<
  Assignable<
    typeof Meta.mapMetaLeadToIncoming,
    (
      lead: CMetaLead,
      opts: { mapping: Record<string, string>; consentText: string; pageId?: string | null; receivedAt: Date },
    ) => IncomingLead
  >
>();

// ---------------------------------------------------------------------------
// [storage]
// ---------------------------------------------------------------------------
assertType<
  Assignable<typeof Storage.PHOTO_CONSTRAINTS, { maxBytes: number; maxCount: number; mimeTypes: readonly string[] }>
>();
assertType<
  Assignable<typeof Storage.validatePhotoFiles, (files: File[]) => { ok: true } | { ok: false; error: string }>
>();
assertType<Assignable<typeof Storage.uploadLeadPhotos, (files: File[], prefix: string) => Promise<string[]>>>();
assertType<
  Assignable<typeof Storage.getSignedPhotoUrls, (paths: string[], expiresInSeconds?: number) => Promise<string[]>>
>();

// ---------------------------------------------------------------------------
// Exports réels des barrels (exécution)
// ---------------------------------------------------------------------------
const RUNTIME_CONTRACT: Record<string, { load: () => Promise<Record<string, unknown>>; names: string[] }> = {
  ai: {
    load: () => import("@/lib/ai"),
    names: [
      "createAnthropicLlmClient",
      "createFakeLlmClient",
      "callStructured",
      "computeCostMicroEur",
      "monthlyAiCostMicroEur",
    ],
  },
  agents: { load: () => import("@/lib/agents"), names: ["getAgentControl", "logAgentRun"] },
  geo: {
    load: () => import("@/lib/geo"),
    names: [
      "createGeoplateformeGeocoder",
      "createFakeGeocoder",
      "haversineKm",
      "evaluateZone",
      "getActiveServiceArea",
      "seedDefaultServiceArea",
    ],
  },
  crm: {
    load: () => import("@/lib/crm"),
    names: [
      "normalizeEmail",
      "normalizePhone",
      "isMobilePhone",
      "maskEmail",
      "maskPhone",
      "firstNameOnly",
      "findOrCreateContact",
      "ingestIncomingLead",
      "recordLeadEvent",
      "ALLOWED_TRANSITIONS",
      "canTransition",
      "InvalidTransitionError",
      "changeLeadStatus",
      "updateLeadDetails",
      "updateContactLocation",
      "updateLeadLocation",
      "addLeadNote",
      "listLeadsForPipeline",
      "getLeadDetail",
      "listContacts",
      "listContactLeads",
    ],
  },
  messaging: {
    load: () => import("@/lib/messaging"),
    names: [
      "createResendEmailProvider",
      "createBrevoSmsProvider",
      "createFakeEmailProvider",
      "createFakeSmsProvider",
      "aiDisclosurePrefix",
      "ensureAiDisclosure",
      "renderTemplate",
      "hashOptOutValue",
      "isOptedOut",
      "addOptOut",
      "createSignedToken",
      "verifySignedToken",
      "chooseChannel",
      "sendTemplatedMessage",
      "sendApprovedMessage",
      "DEFAULT_TEMPLATES",
      "seedDefaultTemplates",
    ],
  },
  notify: {
    load: () => import("@/lib/notify"),
    names: ["createTelegramClient", "createFakeTelegramClient", "formatTelegramMessage", "notifyOwners"],
  },
  auth: {
    load: () => import("@/lib/auth"),
    names: [
      "getCurrentUser",
      "requireUser",
      "requireOwner",
      "can",
      "canAccessLead",
      "createSupabaseServerClient",
      "createSupabaseBrowserClient",
      "createSupabaseAdminClient",
    ],
  },
  meta: {
    load: () => import("@/lib/meta"),
    names: [
      "verifyMetaSignature",
      "parseLeadgenWebhook",
      "createMetaGraphClient",
      "createFakeMetaGraphClient",
      "mapMetaLeadToIncoming",
    ],
  },
  storage: {
    load: () => import("@/lib/storage"),
    names: ["PHOTO_CONSTRAINTS", "validatePhotoFiles", "uploadLeadPhotos", "getSignedPhotoUrls"],
  },
};

describe("contrats des modules", () => {
  for (const [moduleName, { load, names }] of Object.entries(RUNTIME_CONTRACT)) {
    it(`@/lib/${moduleName} expose toutes les valeurs du contrat`, async () => {
      const mod = await load();
      const missing = names.filter((name) => mod[name] === undefined);
      expect(missing).toEqual([]);
    });
  }

  it("les modèles de messages couvrent les 4 clés, en email ET en SMS", async () => {
    const { DEFAULT_TEMPLATES } = await import("@/lib/messaging");
    const pairs = new Set(DEFAULT_TEMPLATES.map((t) => `${t.key}:${t.channel}`));
    for (const key of ["accuse_reception", "complement_infos", "relance_complement", "refus_hors_zone"]) {
      expect(pairs.has(`${key}:email`)).toBe(true);
      expect(pairs.has(`${key}:sms`)).toBe(true);
    }
  });

  it("aiDisclosurePrefix respecte le texte imposé", async () => {
    const { aiDisclosurePrefix } = await import("@/lib/messaging");
    expect(aiDisclosurePrefix("Société Test")).toBe("Assistant automatique de Société Test");
  });
});
