/**
 * Données de la démonstration locale : 17 demandes FICTIVES, passées par le vrai circuit de
 * l'agent 1 (extraction par un faux modèle, géocodage factice des communes autour de Melun),
 * puis quelques gestes de l'équipe (appel, visite, signature, perte).
 *
 * Noms inventés, emails en @example.fr, téléphones dans les tranches réservées à la fiction
 * (01 99 00 xx xx, 06 39 98 xx xx). Aucun message ne part : simulation globale activée,
 * fournisseurs factices. Rejouable : une demande déjà présente (même référence) est ignorée.
 */
import { eq, isNull, min, sql } from "drizzle-orm";
import {
  processLead,
  recordProcessingFailure,
  type CollecteDeps,
  type Extraction,
} from "@/agents/collecte";
import { prepareQuoteForLead } from "@/agents/devis";
import { appointments, contacts, leadEvents, leads, quotes, templates, users } from "@/db/schema";
import type { Db } from "@/db/types";
import { createFakeLlmClient } from "@/lib/ai";
import { addDays, createAppointment, localDateKey, parseSlot } from "@/lib/agenda";
import { addLeadNote, changeLeadStatus, findLeadBySourceRef, ingestIncomingLead, type IncomingLead } from "@/lib/crm";
import { createFakeGeocoder, seedDefaultServiceArea, type GeocodeQuery, type GeocodeResult } from "@/lib/geo";
import { createFakeEmailProvider, createFakeSmsProvider, seedDefaultTemplates } from "@/lib/messaging";
import { createFakeTelegramClient } from "@/lib/notify";
import { createJob } from "@/lib/jobs";
import { loadWindowGrid, saveWindowGrid, type WindowGrid } from "@/lib/pricing";
import { createQuoteAttachmentResolver, sendQuoteToClient, validateQuote } from "@/lib/quotes";
import { getSetting, seedDefaultSettings, setSetting } from "@/lib/settings";
import type { LeadStatus, LossReason, ServiceKey } from "@/lib/domain";

export const DEMO_COMPANY_NAME = "Nettoyage Démo";

/** Secteurs du site de démonstration (codes INSEE vérifiés, voir src/content/communes.ts). */
export const DEMO_SITE = {
  nomZone: "Sud Seine-et-Marne",
  secteurs: [
    { nom: "Secteur Melun", ville: "Melun", communes: ["77288", "77285", "77152", "77487"] },
    { nom: "Secteur Fontainebleau", ville: "Fontainebleau", communes: ["77186", "77014", "77022", "77037", "77441", "77316"] },
  ],
  // Démo : page Tarifs visible (elle n'existe que si la grille des vitres est réglée).
  afficherTarifs: true, whatsapp: "", devisSousHeures: 0, interventionWeekend: false, debutInterventions: null, afficherVideos: true,
};
export const DEMO_OWNER_ID = "00000000-0000-4000-8000-00000000d001";
export const DEMO_EMPLOYEE_ID = "00000000-0000-4000-8000-00000000d002";
export const DEMO_OWNER_EMAIL = "proprietaire@example.fr";
export const DEMO_EMPLOYEE_EMAIL = "employe@example.fr";

// ---------------------------------------------------------------------------
// Géocodage factice (coordonnées réelles des communes, aucune adresse réelle)
// ---------------------------------------------------------------------------

const TOWNS = [
  { city: "Melun", postcode: "77000", citycode: "77288", lat: 48.5421, lng: 2.6554 },
  { city: "Dammarie-les-Lys", postcode: "77190", citycode: "77152", lat: 48.515, lng: 2.6386 },
  { city: "Le Mée-sur-Seine", postcode: "77350", citycode: "77285", lat: 48.5333, lng: 2.6289 },
  { city: "Cesson", postcode: "77240", citycode: "77067", lat: 48.5626, lng: 2.6044 },
  { city: "Savigny-le-Temple", postcode: "77176", citycode: "77445", lat: 48.5747, lng: 2.5828 },
  { city: "Fontainebleau", postcode: "77300", citycode: "77186", lat: 48.4047, lng: 2.7016 },
  { city: "Brie-Comte-Robert", postcode: "77170", citycode: "77053", lat: 48.6917, lng: 2.61 },
  { city: "Meaux", postcode: "77100", citycode: "77284", lat: 48.9601, lng: 2.8788 },
] as const;

export function demoGeocode(q: GeocodeQuery): GeocodeResult | null {
  const postcode = q.postcode?.trim() || q.address?.match(/\b\d{5}\b/)?.[0] || null;
  const city = q.city?.trim().toLowerCase() ?? null;
  const town = TOWNS.find((t) => t.postcode === postcode) ?? TOWNS.find((t) => city && t.city.toLowerCase() === city);
  if (!town) return null;
  const street = q.address?.trim() && !/^\d{5}$/.test(q.address.trim()) ? `${q.address.trim()} ` : "";
  return {
    lat: town.lat,
    lng: town.lng,
    label: `${street}${town.postcode} ${town.city}`,
    postcode: town.postcode,
    city: town.city,
    citycode: town.citycode,
    score: 0.9,
    type: street ? "housenumber" : "municipality",
  };
}

// ---------------------------------------------------------------------------
// Les demandes
// ---------------------------------------------------------------------------

type Person = { firstName: string; lastName: string; email: string | null; phone: string | null; company?: string };

type DemoLead = {
  key: string;
  source: IncomingLead["source"];
  person: Person;
  type?: "particulier" | "pro";
  place: { address?: string; postcode?: string; city?: string };
  /** Heures écoulées depuis la réception. */
  hoursAgo: number;
  known?: IncomingLead["known"];
  message?: string;
  /** Réponse du faux modèle ; absente = la demande n'est pas traitée par l'agent. */
  extraction?: Partial<Extraction> & { resume: string };
  /** Gestes de l'équipe après le traitement, dans l'ordre. */
  then?: Array<{ to: LeadStatus; lossReason?: LossReason; note?: string }>;
  assignToEmployee?: boolean;
  /** Échec simulé du traitement (ligne rouge dans l'écran Agents). */
  failure?: string;
  /** Traitée APRÈS le retrait de la pré-approbation des modèles : message en attente de validation. */
  pendingApproval?: boolean;
  /** Chemins de photos FICTIFS (aucun stockage en démonstration : la fiche le signale). */
  photos?: string[];
  /** Origine d'une demande du site (encart « Origine » de la fiche). */
  origin?: IncomingLead["origin"];
};

function extraction(partial: Partial<Extraction> & { resume: string }): Extraction {
  return {
    intention: "demande_prestation",
    typeClient: "inconnu",
    service: "inconnu",
    surfaceM2: null,
    nombrePieces: null,
    quantite: null,
    niveauSalissure: null,
    dateSouhaitee: null,
    dateSouhaiteeTexte: null,
    etage: null,
    ascenseur: null,
    photosMentionnees: false,
    nomSociete: null,
    localisation: { adresse: null, codePostal: null, ville: null },
    ...partial,
  };
}

const svc = (s: ServiceKey) => s;

export const DEMO_LEADS: readonly DemoLead[] = [
  {
    key: "lea",
    source: "meta_lead_ads",
    person: { firstName: "Léa", lastName: "Garnier", email: "lea.garnier@example.fr", phone: "06 39 98 10 01" },
    place: { postcode: "77000", city: "Melun" },
    hoursAgo: 190,
    known: { service: svc("fin_de_bail"), surfaceM2: 45, soilingLevel: "standard" },
    message: "T2 de 45 m², état des lieux de sortie prévu le 20.",
    extraction: { typeClient: "particulier", service: "fin_de_bail", surfaceM2: 45, nombrePieces: 2, niveauSalissure: "standard", dateSouhaiteeTexte: "avant le 20", resume: "Ménage de fin de bail d'un T2 de 45 m² avant un état des lieux." },
    then: [
      { to: "contacte", note: "Appelée : disponible mardi matin. Clés chez la gardienne." },
      { to: "visite_prevue" },
    ],
    assignToEmployee: true,
  },
  {
    key: "hugo",
    source: "site",
    person: { firstName: "Hugo", lastName: "Lambert", email: "hugo.lambert@example.fr", phone: "06 39 98 10 02" },
    place: { address: "12 rue des Fleurs", postcode: "77190", city: "Dammarie-les-Lys" },
    photos: ["demo/hugo/salon.jpg", "demo/hugo/cuisine.jpg"],
    origin: { page: "/lavage-de-vitres/dammarie-les-lys", landing: "/lavage-de-vitres/dammarie-les-lys", utm: {}, adClick: null, referrer: "google.fr" },
    hoursAgo: 170,
    known: { service: svc("apres_travaux"), surfaceM2: 80, soilingLevel: "tres_sale" },
    message: "Rénovation complète terminée, beaucoup de poussière de plâtre.",
    extraction: { typeClient: "particulier", service: "apres_travaux", surfaceM2: 80, niveauSalissure: "tres_sale", resume: "Nettoyage après travaux de rénovation, 80 m², très poussiéreux." },
    then: [{ to: "devis_a_valider" }, { to: "devis_valide" }, { to: "contacte" }, { to: "signe", note: "Accord donné par téléphone, intervention le 12." }],
  },
  {
    key: "sarah",
    source: "meta_lead_ads",
    person: { firstName: "Sarah", lastName: "Petit", email: "sarah.petit@example.fr", phone: "06 39 98 10 03" },
    place: { postcode: "77350", city: "Le Mée-sur-Seine" },
    hoursAgo: 150,
    known: { service: svc("canape"), quantity: 1 },
    message: "Canapé 3 places en tissu, taches de café.",
    extraction: { typeClient: "particulier", service: "canape", quantite: 1, resume: "Nettoyage d'un canapé 3 places en tissu taché." },
    then: [{ to: "contacte" }, { to: "perdu", lossReason: "prix" }],
  },
  {
    // Même contact que « sarah » (même email) : deuxième demande, confiée à l'employé. Montre la
    // liste des contacts et l'encart « Autres demandes » (l'employé ne voit pas la première).
    key: "sarah-matelas",
    source: "meta_lead_ads",
    person: { firstName: "Sarah", lastName: "Petit", email: "sarah.petit@example.fr", phone: "06 39 98 10 03" },
    place: { postcode: "77350", city: "Le Mée-sur-Seine" },
    hoursAgo: 20,
    known: { service: svc("matelas"), quantity: 2 },
    message: "Finalement deux matelas à nettoyer, taches d'enfant.",
    extraction: { typeClient: "particulier", service: "matelas", quantite: 2, resume: "Nettoyage de deux matelas tachés." },
    assignToEmployee: true,
  },
  {
    key: "copro-tilleuls",
    source: "site",
    type: "pro",
    person: { firstName: "Nadia", lastName: "Robert", email: "syndic.tilleuls@example.fr", phone: "01 99 00 10 04", company: "Syndic Les Tilleuls (fictif)" },
    place: { address: "3 allée des Tilleuls", postcode: "77240", city: "Cesson" },
    hoursAgo: 120,
    known: { service: svc("parties_communes"), surfaceM2: 600 },
    message: "Résidence de 4 bâtiments, entretien hebdomadaire des halls et escaliers.",
    extraction: { typeClient: "pro", service: "parties_communes", surfaceM2: 600, nomSociete: "Syndic Les Tilleuls", resume: "Entretien hebdomadaire des parties communes d'une résidence de 4 bâtiments." },
    then: [{ to: "devis_a_valider" }],
    assignToEmployee: true,
  },
  {
    key: "bureaux",
    source: "site",
    type: "pro",
    person: { firstName: "Thomas", lastName: "Girard", email: "t.girard@example.fr", phone: "01 99 00 10 05", company: "Cabinet Girard (fictif)" },
    place: { address: "8 avenue Thiers", postcode: "77000", city: "Melun" },
    hoursAgo: 100,
    known: { service: svc("bureaux_commerces"), surfaceM2: 220 },
    message: "Bureaux de 220 m², passage 3 fois par semaine en soirée.",
    extraction: { typeClient: "pro", service: "bureaux_commerces", surfaceM2: 220, nomSociete: "Cabinet Girard", resume: "Nettoyage de bureaux de 220 m², trois soirs par semaine." },
    then: [{ to: "devis_a_valider" }, { to: "devis_valide" }],
  },
  {
    key: "camille",
    source: "meta_lead_ads",
    person: { firstName: "Camille", lastName: "Roux", email: "camille.roux@example.fr", phone: "06 39 98 10 06" },
    place: { postcode: "77176", city: "Savigny-le-Temple" },
    hoursAgo: 72,
    known: { service: svc("fin_de_bail"), soilingLevel: "tres_sale" },
    message: "Appartement très sale, four et salle de bain à reprendre.",
    extraction: { typeClient: "particulier", service: "fin_de_bail", niveauSalissure: "tres_sale", resume: "Ménage de fin de bail d'un appartement très sale (four, salle de bain)." },
  },
  {
    key: "paul",
    source: "site",
    person: { firstName: "Paul", lastName: "Fontaine", email: "paul.fontaine@example.fr", phone: "06 39 98 10 07" },
    place: { postcode: "77300", city: "Fontainebleau" },
    hoursAgo: 60,
    known: { service: svc("apres_demenagement"), surfaceM2: 95 },
    message: "Maison vide après déménagement.",
    extraction: { typeClient: "particulier", service: "apres_demenagement", surfaceM2: 95, resume: "Nettoyage d'une maison de 95 m² vidée après déménagement." },
    assignToEmployee: true,
  },
  {
    key: "ines",
    source: "meta_lead_ads",
    person: { firstName: "Inès", lastName: "Mercier", email: null, phone: "06 39 98 10 08" },
    place: { postcode: "77190", city: "Dammarie-les-Lys" },
    hoursAgo: 48,
    known: { service: svc("matelas") },
    message: "Deux matelas à nettoyer.",
    extraction: { typeClient: "particulier", service: "matelas", quantite: 2, resume: "Nettoyage de deux matelas." },
  },
  {
    key: "julien",
    source: "meta_lead_ads",
    person: { firstName: "Julien", lastName: "Faure", email: "julien.faure@example.fr", phone: "06 39 98 10 09" },
    place: { postcode: "77100", city: "Meaux" },
    hoursAgo: 30,
    known: { service: svc("fin_de_bail"), surfaceM2: 50, soilingLevel: "standard" },
    message: "Studio à Meaux, état des lieux la semaine prochaine.",
    extraction: { typeClient: "particulier", service: "fin_de_bail", surfaceM2: 50, niveauSalissure: "standard", resume: "Ménage de fin de bail d'un appartement de 50 m² à Meaux." },
  },
  {
    key: "spam",
    source: "site",
    person: { firstName: "Promo", lastName: "Référencement", email: "contact@example.fr", phone: null },
    place: { postcode: "77000" },
    hoursAgo: 26,
    message: "Boostez votre visibilité ! Première page Google garantie, cliquez ici.",
    extraction: { intention: "spam", resume: "Message publicitaire sans rapport avec une demande de nettoyage." },
  },
  {
    key: "emma",
    source: "site",
    person: { firstName: "Emma", lastName: "Chevalier", email: "emma.chevalier@example.fr", phone: "06 39 98 10 11" },
    place: { postcode: "77170", city: "Brie-Comte-Robert" },
    hoursAgo: 20,
    known: { service: svc("tapis"), quantity: 3 },
    message: "Trois tapis en laine.",
    extraction: { typeClient: "particulier", service: "tapis", quantite: 3, resume: "Nettoyage de trois tapis en laine." },
  },
  {
    key: "question",
    source: "meta_lead_ads",
    person: { firstName: "Bernard", lastName: "Leroy", email: "b.leroy@example.fr", phone: "06 39 98 10 12" },
    place: { postcode: "77350" },
    hoursAgo: 12,
    message: "Vous intervenez le dimanche ? Je voudrais juste savoir avant de demander un devis.",
    extraction: { intention: "autre", resume: "Question sur les interventions le dimanche, pas encore de demande précise." },
  },
  {
    key: "chantier",
    source: "partenaire",
    type: "pro",
    person: { firstName: "Karim", lastName: "Benali", email: "k.benali@example.fr", phone: "01 99 00 10 13", company: "Bâti Seine (fictif)" },
    place: { postcode: "77000", city: "Melun" },
    hoursAgo: 8,
  },
  {
    key: "erreur",
    source: "meta_lead_ads",
    person: { firstName: "Manon", lastName: "Blanc", email: "manon.blanc@example.fr", phone: "06 39 98 10 14" },
    place: { postcode: "77240", city: "Cesson" },
    hoursAgo: 3,
    known: { service: svc("moquette") },
    failure: "Géoplateforme indisponible (erreur simulée pour la démonstration)",
  },
  {
    key: "lucas",
    source: "meta_lead_ads",
    person: { firstName: "Lucas", lastName: "Morel", email: "lucas.morel@example.fr", phone: "06 39 98 10 15" },
    place: { postcode: "77000", city: "Melun" },
    hoursAgo: 1.5,
    known: { service: svc("canape"), quantity: 2 },
    message: "Deux canapés en cuir clair.",
    extraction: { typeClient: "particulier", service: "canape", quantite: 2, resume: "Nettoyage de deux canapés en cuir clair." },
    pendingApproval: true,
  },
  {
    key: "chloe",
    source: "site",
    person: { firstName: "Chloé", lastName: "Martin", email: "chloe.martin@example.fr", phone: "06 39 98 10 16" },
    place: { postcode: "77190", city: "Dammarie-les-Lys" },
    hoursAgo: 0.5,
    known: { service: svc("moquette") },
    message: "Moquette du salon et de deux chambres.",
    extraction: { typeClient: "particulier", service: "moquette", resume: "Nettoyage de moquette (salon et deux chambres), surface non précisée." },
    pendingApproval: true,
  },
];

function toIncoming(d: DemoLead, receivedAt: Date, consentText: string): IncomingLead {
  const inbound = d.source === "meta_lead_ads" || d.source === "site";
  return {
    source: d.source,
    sourceRef: `demo-${d.key}`,
    receivedAt,
    contact: {
      type: d.type ?? "particulier",
      firstName: d.person.firstName,
      lastName: d.person.lastName,
      email: d.person.email,
      phone: d.person.phone,
      companyName: d.person.company ?? null,
      address: d.place.address ?? null,
      postcode: d.place.postcode ?? null,
      city: d.place.city ?? null,
    },
    consent: inbound ? { text: consentText, channel: d.source === "site" ? "site_form" : "meta_form", at: receivedAt } : null,
    answers: { ...(d.message ? { message: d.message } : {}) },
    known: d.known ?? {},
    message: d.message ?? null,
    ...(d.photos ? { photos: d.photos } : {}),
    ...(d.origin ? { origin: d.origin } : {}),
  };
}

// ---------------------------------------------------------------------------
// Chargement
// ---------------------------------------------------------------------------

export type DemoSeedResult = {
  ownerId: string;
  employeeId: string;
  /** Identifiant de chaque demande, par clé (`lea`, `spam`…). */
  leads: Record<string, string>;
  created: number;
};

async function setTemplatesApproved(db: Db, approved: boolean, now: Date): Promise<void> {
  await db
    .update(templates)
    .set(approved ? { approvedAt: now, approvedBy: DEMO_OWNER_ID } : { approvedAt: null, approvedBy: null })
    .where(approved ? isNull(templates.approvedAt) : sql`true`);
}

/** Recale l'historique d'une demande sur sa date de réception (l'ordre est conservé). */
async function alignEvents(db: Db, leadId: string, receivedAt: Date): Promise<void> {
  const [row] = await db.select({ first: min(leadEvents.createdAt) }).from(leadEvents).where(eq(leadEvents.leadId, leadId));
  if (!row?.first) return;
  const delta = receivedAt.getTime() - new Date(row.first).getTime();
  await db
    .update(leadEvents)
    .set({ createdAt: sql`${leadEvents.createdAt} + (${delta} * interval '1 millisecond')` })
    .where(eq(leadEvents.leadId, leadId));
}

/**
 * Installe la démonstration (rejouable) : réglages, zone, modèles, deux comptes, 17 demandes.
 * La simulation globale reste activée et, à la fin, les modèles ne sont PAS pré-approuvés
 * (comme à la livraison) : un nouveau message passe par « À valider ».
 */
export async function seedDemo(db: Db, opts: { now?: Date; appUrl?: string } = {}): Promise<DemoSeedResult> {
  const now = opts.now ?? new Date();
  await seedDefaultSettings(db);
  await seedDefaultServiceArea(db);
  await seedDefaultTemplates(db);

  const societe = await getSetting(db, "societe");
  if (societe.nom !== DEMO_COMPANY_NAME) {
    await setSetting(db, "societe", { ...societe, nom: DEMO_COMPANY_NAME, telephone: "01 99 00 00 00" }, null);
  }
  const agents = await getSetting(db, "agents");
  if (!agents.simulationGlobale) await setSetting(db, "agents", { ...agents, simulationGlobale: true }, null);
  // Site vitrine : deux secteurs, pour voir les pages de communes en local.
  const site = await getSetting(db, "site");
  if (site.secteurs.length === 0) await setSetting(db, "site", DEMO_SITE, null);

  await db
    .insert(users)
    .values([
      { id: DEMO_OWNER_ID, email: DEMO_OWNER_EMAIL, fullName: "Camille Durand (démo)", role: "proprietaire" },
      { id: DEMO_EMPLOYEE_ID, email: DEMO_EMPLOYEE_EMAIL, fullName: "Sam Martin (démo)", role: "employe" },
    ])
    .onConflictDoNothing();

  const collecte = await getSetting(db, "collecte");
  const consentText = collecte.texteConsentementMeta.replaceAll("{{nom_societe}}", DEMO_COMPANY_NAME);

  let clock = now;
  const baseDeps = {
    db,
    geocoder: createFakeGeocoder(demoGeocode),
    messaging: { db, email: createFakeEmailProvider(), sms: createFakeSmsProvider(), now: () => clock },
    telegram: createFakeTelegramClient(),
    appUrl: opts.appUrl ?? "http://127.0.0.1:3000",
    now: () => clock,
    emit: async () => undefined,
  } satisfies Omit<CollecteDeps, "llm">;

  const result: DemoSeedResult = { ownerId: DEMO_OWNER_ID, employeeId: DEMO_EMPLOYEE_ID, leads: {}, created: 0 };
  const ordered = [...DEMO_LEADS].sort((a, b) => Number(Boolean(a.pendingApproval)) - Number(Boolean(b.pendingApproval)));
  let approvalPhase = false;

  for (const d of ordered) {
    const existing = await findLeadBySourceRef(db, d.source, `demo-${d.key}`);
    if (existing) {
      result.leads[d.key] = existing.id;
      continue;
    }
    if (!approvalPhase) {
      approvalPhase = true;
      await setTemplatesApproved(db, true, now);
    }
    if (d.pendingApproval) await setTemplatesApproved(db, false, now);

    const receivedAt = new Date(now.getTime() - d.hoursAgo * 3_600_000);
    const { lead } = await ingestIncomingLead(db, toIncoming(d, receivedAt, consentText));
    result.leads[d.key] = lead.id;
    result.created += 1;
    clock = new Date(receivedAt.getTime() + 90_000);

    if (d.extraction) {
      const llm = createFakeLlmClient([JSON.stringify(extraction(d.extraction))]);
      await processLead({ ...baseDeps, llm }, lead.id);
    }
    if (d.failure) await recordProcessingFailure(baseDeps, lead.id, new Error(d.failure));
    if (d.assignToEmployee) await db.update(leads).set({ assignedTo: DEMO_EMPLOYEE_ID }).where(eq(leads.id, lead.id));

    for (const step of d.then ?? []) {
      await changeLeadStatus(db, {
        leadId: lead.id,
        to: step.to,
        ...(step.lossReason ? { lossReason: step.lossReason } : {}),
        actorType: "humain",
        actorId: DEMO_OWNER_ID,
        now: clock,
      });
      if (step.note) await addLeadNote(db, lead.id, step.note, DEMO_OWNER_ID);
    }
    await alignEvents(db, lead.id, receivedAt);
  }

  // Comme à la livraison : modèles non pré-approuvés (chaque message passe par « À valider »).
  if (result.created > 0) await setTemplatesApproved(db, false, now);
  await seedDemoQuotes(db, now, opts.appUrl ?? "http://127.0.0.1:3000");
  await seedDemoAppointments(db, now);
  return result;
}

/** Quelques rendez-vous dans l'agenda des prochains jours (une seule fois). */
async function seedDemoAppointments(db: Db, now: Date): Promise<void> {
  const [existing] = await db.select({ id: appointments.id }).from(appointments).limit(1);
  if (existing) return;
  const { fuseau } = await getSetting(db, "horaires");
  const today = localDateKey(now, fuseau);
  const owner = { id: DEMO_OWNER_ID, role: "proprietaire" as const };
  const entries = [
    { day: 1, start: "14:00", end: "15:00", kind: "visite", title: "Visite pour devis, copropriété", assigneeId: DEMO_OWNER_ID, place: "Fontainebleau" },
    { day: 1, start: "16:00", end: "17:00", kind: "rendez_vous", title: "Récupérer le matériel", assigneeId: DEMO_EMPLOYEE_ID, place: "Melun" },
    { day: 2, start: "10:00", end: "10:15", kind: "appel", title: "Rappeler Mme Leroy (devis vitrine)", assigneeId: DEMO_OWNER_ID, place: "Au téléphone" },
    { day: 3, start: "09:00", end: "12:00", kind: "indisponible", title: "Rendez-vous comptable", assigneeId: DEMO_OWNER_ID, place: null },
  ] as const;
  for (const e of entries) {
    const slot = parseSlot({ date: addDays(today, e.day), start: e.start, end: e.end }, fuseau);
    if ("error" in slot) continue;
    await createAppointment(db, owner, { kind: e.kind, title: e.title, ...slot, assigneeId: e.assigneeId, leadId: null, place: e.place, notes: null }, { force: true, now });
  }
}

/** Grille d'EXEMPLE de la démo (jamais celle du dirigeant). */
const DEMO_GRID: WindowGrid = {
  articles: {
    fenetres: { prixCents: 800, minutes: 6 },
    portesFenetres: { prixCents: 1200, minutes: 8 },
    baies: { prixCents: 2200, minutes: 12 },
    fenetresToit: { prixCents: 1500, minutes: 10 },
    vitrines: null,
    portesVitrees: null,
    entrees: null,
  },
  cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
  salissureBp: { leger: 10000, standard: 10000, tres_sale: 13000 },
  petitsCarreauxBp: 5000,
  encadrementsBp: 2000,
  veranda: null,
  hauteurBp: { plain_pied: 0, un_etage: 1000, plusieurs_etages: null },
  etageSansAscenseur: { aPartirDe: 3, parEtageCents: 300 },
  frequenceRemiseBp: { une_fois: 0, mensuel: 1500, trimestriel: 1000, semestriel: 500 },
  visiteAuDelaDeVitres: null,
};

/**
 * Phases 2 et 3 dans la démo : un pré-devis de vitres à valider (Nadia) et un devis validé,
 * envoyé (simulation), signé, avec une intervention planifiée demain (Bruno). Rejouable.
 */
async function seedDemoQuotes(db: Db, now: Date, appUrl: string): Promise<void> {
  if (await findLeadBySourceRef(db, "site", "demo-vitres-nadia")) return;
  if (!(await loadWindowGrid(db, "vitres"))) await saveWindowGrid(db, "vitres", DEMO_GRID, 6000);

  const make = async (key: string, person: { firstName: string; lastName: string; email: string; phone: string }, vitres: Record<string, unknown>, quantity: number) => {
    const [contact] = await db
      .insert(contacts)
      .values({
        firstName: person.firstName,
        lastName: person.lastName,
        email: person.email,
        emailNormalized: person.email,
        phone: person.phone,
        phoneE164: `+33${person.phone.replace(/\s/g, "").slice(1)}`,
        type: "particulier",
        consentAt: now,
        consentText: "J'accepte d'être recontacté au sujet de ma demande (démo).",
        consentChannel: "site",
      })
      .returning();
    const [lead] = await db
      .insert(leads)
      .values({
        contactId: contact.id,
        source: "site",
        sourceRef: `demo-vitres-${key}`,
        status: "qualifie",
        service: "vitres",
        quantity,
        options: { vitres },
        city: "Melun",
        postcode: "77000",
        addressLabel: "8 Rue de l'Exemple 77000 Melun",
        distanceKm: 3,
        receivedAt: new Date(now.getTime() - 3 * 3_600_000),
        qualifiedAt: new Date(now.getTime() - 2 * 3_600_000),
      })
      .returning();
    return lead;
  };
  const llm = createFakeLlmClient([
    JSON.stringify({
      descriptif: "Lavage des vitres d'une maison, intérieur et extérieur : 6 fenêtres, 2 portes-fenêtres et 1 baie vitrée, cadres et rebords compris.",
      message: "Nous vous remercions de votre demande. Vous trouverez ci-joint notre proposition pour le lavage des vitres de votre maison.",
    }),
    JSON.stringify({
      descriptif: "Lavage des vitres d'une maison, intérieur et extérieur : 8 fenêtres, passage tous les trois mois.",
      message: "Merci pour votre confiance. Voici notre devis pour l'entretien régulier de vos vitres, avec la remise de passage trimestriel.",
    }),
  ]);
  const deps = { db, llm, telegram: createFakeTelegramClient(), appUrl, now: () => now };

  const nadia = await make(
    "nadia",
    { firstName: "Nadia", lastName: "Roux", email: "nadia.roux@example.fr", phone: "06 39 98 10 30" },
    { lieu: "maison", quantites: { fenetres: 6, portesFenetres: 2, baies: 1 }, cotes: "les_deux", hauteur: "un_etage", options: ["encadrements"] },
    9,
  );
  await prepareQuoteForLead(deps, nadia.id);

  const bruno = await make(
    "bruno",
    { firstName: "Bruno", lastName: "Faure", email: "bruno.faure@example.fr", phone: "06 39 98 10 31" },
    { lieu: "maison", quantites: { fenetres: 8 }, cotes: "les_deux", frequence: "trimestriel", options: [] },
    8,
  );
  await prepareQuoteForLead(deps, bruno.id);
  const [quote] = await db.select().from(quotes).where(eq(quotes.leadId, bruno.id));
  if (!quote) return;
  await validateQuote(db, { quoteId: quote.id, userId: DEMO_OWNER_ID, now });
  await sendQuoteToClient(
    { db, email: createFakeEmailProvider(), sms: createFakeSmsProvider(), now: () => now, attachmentsFor: createQuoteAttachmentResolver(db) },
    { quoteId: quote.id, userId: DEMO_OWNER_ID },
  );
  await changeLeadStatus(db, { leadId: bruno.id, to: "signe", actorType: "humain", actorId: DEMO_OWNER_ID, now });
  const tomorrow = new Date(now.getTime() + 86_400_000);
  tomorrow.setUTCHours(8, 0, 0, 0);
  await createJob(db, { leadId: bruno.id, scheduledAt: tomorrow, teamUserIds: [DEMO_EMPLOYEE_ID], userId: DEMO_OWNER_ID, now });
}

/** Demandes assignées à l'employé de démonstration (pour vérifier ses droits). */
export const EMPLOYEE_LEAD_KEYS = DEMO_LEADS.filter((d) => d.assignToEmployee).map((d) => d.key);

