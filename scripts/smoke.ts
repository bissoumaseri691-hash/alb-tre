/**
 * Test de fumée : `pnpm smoke` — démarre l'application complète sur une base NEUVE (en mémoire,
 * données de démonstration), appelle chaque page et chaque route comme le ferait un navigateur,
 * puis recommence connecté comme l'employé. Échoue au moindre écart ou à la moindre erreur dans
 * les journaux du serveur. Aucun compte externe, aucun message envoyé.
 *
 * Un seul `next dev` par projet : arrêter `pnpm demo` avant de lancer ce test.
 */
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { createComplementToken } from "@/agents/collecte";
import { fullSchema } from "@/db/full-schema";
import { leads } from "@/db/schema";
import type { Db } from "@/db/types";
import { createDemandeFormToken, loadSiteConsentText, submitComplement, submitDemande } from "@/lib/forms";
import { computeMetaSignatureHeader } from "@/lib/meta";
import { DELETE_CONFIRMATION_WORD, eraseContact } from "@/lib/rgpd";
import { seedDemo, type DemoSeedResult } from "./demo-data";
import { demoEnv, freePort, openDemoDatabase, randomSecret, startNextDev, waitForHttp, type NextDev } from "./lib/demo-stack";

type Result = { name: string; ok: boolean; detail?: string };
const results: Result[] = [];

function record(name: string, ok: boolean, detail?: string) {
  results.push({ name, ok, ...(detail ? { detail } : {}) });
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

type Expect = {
  status: number | number[];
  contains?: string[];
  absent?: string[];
  location?: string;
  /** En-tête attendu : nom et texte qu'il doit contenir. */
  header?: [string, string];
};

async function check(base: string, label: string, path: string, expect: Expect, init: RequestInit = {}): Promise<string> {
  try {
    const res = await fetch(`${base}${path}`, { redirect: "manual", signal: AbortSignal.timeout(180_000), ...init });
    const body = await res.text();
    const statuses = Array.isArray(expect.status) ? expect.status : [expect.status];
    const problems: string[] = [];
    if (!statuses.includes(res.status)) problems.push(`statut ${res.status} (attendu ${statuses.join(" ou ")})`);
    const location = res.headers.get("location") ?? "";
    if (expect.location && !location.includes(expect.location)) problems.push(`redirection vers « ${location} »`);
    if (expect.header && !(res.headers.get(expect.header[0]) ?? "").includes(expect.header[1])) {
      problems.push(`en-tête ${expect.header[0]} : « ${res.headers.get(expect.header[0]) ?? ""} »`);
    }
    for (const text of expect.contains ?? []) if (!body.includes(text)) problems.push(`texte absent : « ${text} »`);
    for (const text of expect.absent ?? []) if (body.includes(text)) problems.push(`texte présent à tort : « ${text} »`);
    record(`${label} ${path}`, problems.length === 0, problems.join(" ; "));
    return body;
  } catch (err) {
    record(`${label} ${path}`, false, err instanceof Error ? err.message : String(err));
    return "";
  }
}

const VERIFY_TOKEN = "jeton-verification-smoke";
const APP_SECRET = "secret-application-meta-smoke";

/** Lignes du serveur qui signalent une erreur d'exécution. */
const ERROR_LINE = /⨯|Unhandled|uncaughtException|unhandledRejection|TypeError|ReferenceError|server-only|Hydration/;

async function startApp(dbUrl: string, userId: string, secrets: { tokenSigningSecret: string; optOutPepper: string }) {
  const port = await freePort();
  const next = startNextDev({
    port,
    env: demoEnv({
      databaseUrl: dbUrl,
      port,
      userId,
      secrets,
      extra: { META_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN, META_APP_SECRET: APP_SECRET },
    }),
  });
  await next.ready;
  const base = `http://127.0.0.1:${port}`;
  await waitForHttp(`${base}/connexion`);
  return { next, base };
}

function scanLogs(label: string, next: NextDev) {
  const errors = next.output.filter((line) => ERROR_LINE.test(line));
  record(`${label} : aucune erreur dans les journaux du serveur`, errors.length === 0, errors.slice(0, 5).join(" | "));
}

async function ownerChecks(base: string, seeded: DemoSeedResult, remote: Db) {
  const L = seeded.leads;
  console.log("\nPages publiques");
  // Formulaire complet dans le site (démo : tout le catalogue proposé → formulaire toutes prestations).
  await check(base, "public", "/demande", { status: 200, contains: ["Nettoyage Démo", "Demande de devis", 'name="originPage"', "BreadcrumbList"] });
  await check(base, "public", "/demande/merci", { status: 200, contains: ["Merci, votre demande est bien enregistrée"] });
  await check(base, "public", "/confidentialite", { status: 200, contains: ["Nettoyage Démo"] });
  await check(base, "public", "/desinscription", { status: 200 });
  await check(base, "public", "/completer/lien-invalide", { status: 200 });
  const token = createComplementToken(L.camille, 7, new Date());
  await check(base, "public", `/completer/${token}`, { status: 200, contains: ["Surface"] });
  await check(base, "public", "/connexion", { status: [200, 307] });
  await check(base, "public", "/manifest.webmanifest", { status: 200 });
  await check(base, "public", "/icon/192", { status: 200 });

  console.log("\nTableau de bord (propriétaire)");
  // Accueil = site vitrine (démo : tout le catalogue proposé, thème « nettoyage »).
  await check(base, "public", "/", {
    status: 200,
    contains: ["Nettoyage et remise en état", "Votre devis gratuit", "application/ld+json", "Recevoir mon devis gratuit"],
  });
  await check(base, "public", "/?service=canape", { status: 200, contains: ['value="canape" selected'] });
  await check(base, "public", "/robots.txt", { status: 200, contains: ["Disallow: /"] });
  await check(base, "public", "/sitemap.xml", { status: 200, contains: ["<loc>", "/lavage-de-vitres/melun", "/prestations/lavage-vitres-particuliers"] });
  // Site : zone, communes (réglage `site` de la démo) et prestations de vitres.
  await check(base, "public", "/lavage-de-vitres", { status: 200, contains: ["Sud Seine-et-Marne", "Secteur Fontainebleau", "Le Mée-sur-Seine"] });
  await check(base, "public", "/lavage-de-vitres/fontainebleau", {
    status: 200,
    contains: ["Nettoyage de vitres à Fontainebleau", "Étape 1 sur 3", 'value="77300"', "BreadcrumbList", "Rue Grande", "Lavage de vitres à Avon"],
  });
  await check(base, "public", "/lavage-de-vitres/paris", { status: 404 });
  // Page Tarifs (démo : réglage activé, grille des vitres réglée) : prix de la grille, exemples, FAQ.
  await check(base, "public", "/tarifs", { status: 200, contains: ["Prix du lavage de vitres à Melun et Fontainebleau", "Minimum par passage", "Combien pour chez vous", "FAQPage", 'href="/tarifs"'] });
  // Visibilité : questions fréquentes balisées, résumé pour les assistants IA.
  await check(base, "public", "/lavage-de-vitres/avon", { status: 200, contains: ['"@type":"FAQPage"', "Vous déplacez-vous pour un studio"] });
  await check(base, "public", "/llms.txt", { status: 200, contains: ["# Nettoyage Démo", "## Zone d'intervention", "## Questions fréquentes"] });
  // Image de partage de l'accueil : publique (robots des réseaux sociaux, sans session).
  const home = await check(base, "public", "/", { status: 200, contains: ['property="og:image"'] });
  const ogImage = /<meta property="og:image" content="https?:\/\/[^/"]+(\/[^"]+)"/.exec(home)?.[1]?.replaceAll("&amp;", "&");
  if (ogImage) await check(base, "public", ogImage, { status: 200, header: ["content-type", "image/png"] });
  else record("public image de partage", false, "balise og:image absente");
  const copro = await check(base, "public", "/prestations/lavage-vitres-copropriete", {
    status: 200,
    contains: ["Lavage des vitres des parties communes", "Ce qui fait le prix", "Copropriété", "Laveur de vitres nettoyant une grande verrière"],
  });
  // Photo de la prestation : servie par next/image, sans session (le proxy ne doit pas la rediriger).
  const photo = /\/_next\/image\?url=[^"\s]+/.exec(copro)?.[0]?.replaceAll("&amp;", "&");
  if (photo) await check(base, "public", photo, { status: 200, header: ["content-type", "image/"] }, { headers: { accept: "image/webp,*/*" } });
  else record("public photo de prestation", false, "aucune image next/image dans la page");
  await check(base, "public", "/prestations/inconnue", { status: 404 });
  await check(base, "public", "/mentions-legales", { status: 200, contains: ["Mentions légales", "Nettoyage Démo", "[à compléter]"] });
  await check(base, "propriétaire", "/pipeline", { status: 200, contains: ["Pipeline", "Léa", "Hugo", "Mode simulation", "Nouvelle demande"] });
  await check(base, "propriétaire", "/leads/nouvelle", {
    status: 200,
    contains: ["Nouvelle demande", "Contact direct", "Copropriété", "Lieu d&#x27;intervention", "Assignée à", "Enregistrer la demande"],
  });
  await check(base, "propriétaire", "/pipeline?source=site&q=Hugo", { status: 200, contains: ["Hugo"], absent: [">Léa<"] });
  await check(base, "propriétaire", "/a-valider", { status: 200, contains: ["À valider", "Nettoyage Démo"], absent: ["Assistant automatique"] });
  await check(base, "propriétaire", `/leads/${L.lea}`, {
    status: 200,
    contains: ["Léa Garnier", "Visite prévue", "Clés chez la gardienne", "Données personnelles", "Exporter ses données (JSON)", "Supprimer le contact"],
  });
  await check(base, "propriétaire", `/leads/${L.hugo}`, {
    status: 200,
    contains: ["2 photos jointes", "le stockage des photos n&#x27;est pas configuré", "Origine", "Recherche Google", "Page commune : Dammarie-les-Lys"],
  });
  await check(base, "propriétaire", `/leads/${L.lea}/export`, {
    status: 200,
    contains: ['"format": "export-rgpd-contact"', "lea.garnier@example.fr", "Clés chez la gardienne"],
    header: ["content-disposition", "attachment; filename=\"export-rgpd-"],
  });
  await check(base, "propriétaire", "/leads/00000000-0000-4000-8000-000000000000/export", { status: 404 });
  await check(base, "propriétaire", `/leads/${L.spam}`, { status: 200, contains: ["Rejetée"] });
  await check(base, "propriétaire", `/leads/${L.camille}`, { status: 200, contains: ["Informations manquantes"] });
  await check(base, "propriétaire", `/leads/${L.erreur}`, { status: 200, contains: ["Erreur de traitement"] });
  await check(base, "propriétaire", "/leads/00000000-0000-4000-8000-000000000000", { status: 404 });
  await check(base, "propriétaire", "/leads/pas-un-identifiant", { status: 404 });
  await check(base, "propriétaire", "/agents", {
    status: 200,
    contains: ["Mode simulation global", "Coût IA du mois", "Agent 1 — Collecte et qualification", "Géoplateforme indisponible", 'data-tone="danger"'],
  });
  await check(base, "propriétaire", "/indicateurs", {
    status: 200,
    contains: ["Par mois (toutes sources)", "Par source (six mois)", "Publicité Meta", "Site web", "Motifs de rejet", "Spam", "Coût par signé"],
  });
  await check(base, "propriétaire", "/indicateurs?source=site", { status: 200, contains: ["Par mois (Site web)", 'aria-current="page"'] });
  await check(base, "propriétaire", "/indicateurs?source=inconnue", { status: 200, contains: ["Par mois (toutes sources)"] });
  await check(base, "propriétaire", "/indicateurs", { status: 200, contains: ["Avec un devis validé", "Chiffre d&#x27;affaires signé (HT)", "Écarts de prix et motifs de perte du mois"] });
  await check(base, "propriétaire", "/indicateurs/ecarts", { status: 200, contains: ["Écarts de prix", "Propositions pour la grille", "Devis validés", "Motifs de perte"] });
  await check(base, "propriétaire", "/indicateurs/ecarts?mois=2099-01", { status: 200, contains: ["Écarts de prix"] });
  await check(base, "propriétaire", "/publicite", { status: 200, contains: ["Publicité Meta", "Agent 4 pas encore en service", "Par pub", "Alertes et rapports", "Étapes renvoyées à Meta (30 jours)", "Décisions et suite chez Meta"] });
  await check(base, "propriétaire", "/reglages?onglet=publicite", { status: 200, contains: ["Compte publicitaire", "Plafond de budget par jour", "Pixel pour les étapes du CRM", "Appliquer mes décisions chez Meta"] });
  await check(base, "propriétaire", "/reglages?onglet=veille", { status: 200, contains: ["Activités recherchées", "81.2 Entreprises de nettoyage (concurrents)", "opposées à la prospection commerciale"] });
  await check(base, "propriétaire", "/agents", { status: 200, absent: ["pas encore construit"] });
  await check(base, "propriétaire", "/interventions", { status: 200, contains: ["Interventions", "Planning, check-list et photos"] });
  await check(base, "propriétaire", "/agenda", { status: 200, contains: ["Agenda", "Noter un rendez-vous", "Toute l&#x27;équipe"] });
  await check(base, "propriétaire", "/contacts", {
    status: 200,
    contains: ["Contacts", "Sarah Petit", "2 (dont 1 en cours)", "Syndic Les Tilleuls (fictif)", "Hugo Lambert"],
  });
  await check(base, "propriétaire", "/contacts?q=Tilleuls", { status: 200, contains: ["Syndic Les Tilleuls (fictif)"], absent: ["Sarah Petit"] });
  await check(base, "propriétaire", "/contacts?q=introuvable-xyz", { status: 200, contains: ["Aucun contact ne correspond à cette recherche"] });
  await check(base, "propriétaire", "/contacts?type=inconnu", { status: 200, contains: ["Sarah Petit"] });
  await check(base, "propriétaire", `/leads/${L.sarah}`, { status: 200, contains: ["Autres demandes de ce contact", "Nettoyage de matelas"] });
  await check(base, "propriétaire", "/reglages", { status: 200, contains: ["Nom commercial", "Nettoyage Démo", "SIRET", 'aria-current="page"'] });
  await check(base, "propriétaire", "/reglages?onglet=zone", { status: 200, contains: ["Adresse du dépôt", "Voir sur une carte", "code INSEE"] });
  await check(base, "propriétaire", "/reglages?onglet=modeles", {
    status: 200,
    contains: ["Accusé de réception", "Demande de compléments", "Validation à chaque envoi", "Aperçu avec des valeurs d&#x27;exemple", "Approuver ce texte"],
  });
  await check(base, "propriétaire", "/reglages?onglet=collecte", {
    status: 200,
    contains: ["Canal préféré", "Textes de consentement", "Correspondance du formulaire Meta", "Ajouter une question", "Surface (m²)"],
  });
  await check(base, "propriétaire", "/reglages?onglet=horaires", {
    status: 200,
    contains: ["Fuseau horaire", "France métropolitaine (Europe/Paris)", "SMS à partir de", "Récapitulatif du matin"],
  });
  await check(base, "propriétaire", "/reglages?onglet=notifications", {
    status: 200,
    contains: ["Alertes Telegram", "Email récapitulatif du matin", "Voir un aperçu", "Aucun récapitulatif envoyé"],
    absent: ["Pas encore en service"],
  });
  // Aperçu de l'email du matin : HTML statique, sans script, sans coordonnées de client.
  await check(base, "propriétaire", "/reglages/recapitulatif", {
    status: 200,
    contains: ["Récapitulatif du", "Aperçu", "À valider", "Nouvelles demandes", "À appeler", "Coût IA du mois"],
    absent: ["@example.fr", "06 39 98", "01 99 00", "<script"],
    header: ["content-security-policy", "default-src 'none'"],
  });
  await check(base, "propriétaire", "/reglages?onglet=ia", {
    status: 200,
    contains: ["Plafond mensuel (€)", "claude-haiku-5-5", "Tarifs officiels", "Ajouter un modèle"],
  });
  await check(base, "propriétaire", "/reglages?onglet=utilisateurs", {
    status: 200,
    contains: ["Camille Durand (démo)", "pnpm user:create-owner", "Vous ne pouvez pas désactiver votre propre compte", "Compte actif"],
  });
  // Veille B2B (agent 5) : écran des prospects (vide dans la démo, agent éteint).
  await check(base, "propriétaire", "/veille", { status: 200, contains: ["Veille B2B", "Aucun prospect en attente"] });
  // Site et prestations : prestations proposées, zone du site, check-list des interventions.
  await check(base, "propriétaire", "/reglages?onglet=site", {
    status: 200,
    contains: ["Prestations proposées", "Zone présentée sur le site", "Check-list des interventions", "Secteur Fontainebleau"],
  });
  // Grille tarifaire (phase 2) : grille d'exemple pour les logements dans la démo, les autres à remplir ;
  // simulateur, conditions de paiement et numérotation des devis (2d).
  await check(base, "propriétaire", "/reglages?onglet=grille", {
    status: 200,
    contains: ["Grille à remplir", "Frais de déplacement", "Grille : Lavage de vitres (logement)", "Essayer un calcul", "Conditions de paiement", "Numérotation des devis"],
  });
  await check(base, "propriétaire", "/reglages?onglet=inconnu", { status: 200, contains: ["Nom commercial"] });

  console.log("\nAPI");
  await check(base, "API", `/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=4242`, {
    status: 200,
    contains: ["4242"],
  });
  await check(base, "API", "/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=faux&hub.challenge=4242", { status: 403 });
  const body = JSON.stringify({ object: "page", entry: [] });
  await check(base, "API (signature valide)", "/api/webhooks/meta", { status: 200 }, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-hub-signature-256": computeMetaSignatureHeader(body, APP_SECRET) },
  });
  await check(base, "API (signature invalide)", "/api/webhooks/meta", { status: 401 }, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=00" },
  });
  await check(base, "API", "/api/inngest", { status: 200 });

  console.log("\nFormulaires (même logique que les actions serveur, sur la base servie)");
  const now = () => new Date();
  const reportError = (err: unknown) => record("formulaire : aucune erreur signalée", false, String(err));
  const consentText = await loadSiteConsentText(remote);
  const sent = await submitDemande(
    {
      db: remote,
      now,
      emitLeadReceived: async () => undefined,
      uploadPhotos: async () => [],
      reportError,
      newFormToken: (c) => createDemandeFormToken(new Date(), c),
      throttle: () => true,
    },
    {
      values: {
        clientType: "particulier",
        firstName: "Zoé",
        lastName: "Essai",
        email: "zoe.essai@example.fr",
        phone: "06 39 98 99 01",
        postcode: "77000",
        city: "Melun",
        service: "fin_de_bail",
        surfaceM2: "40",
        soilingLevel: "standard",
        consent: "oui",
      },
      formToken: createDemandeFormToken(new Date(Date.now() - 10_000), consentText),
      honeypot: "",
      photos: [],
    },
  );
  record("formulaire /demande : demande enregistrée", sent.ok && Boolean(sent.leadId), sent.ok ? undefined : sent.message);
  await check(base, "propriétaire", "/pipeline?q=Zo%C3%A9", { status: 200, contains: ["Zoé"] });
  const zoeLeadId = sent.ok ? sent.leadId : null;

  const completed = await submitComplement(
    { db: remote, now, emitComplementReceived: async () => undefined, reportError },
    { token, values: { surfaceM2: "55" } },
  );
  record("formulaire /completer : complément enregistré", completed.ok, completed.ok ? undefined : completed.kind);
  await check(base, "propriétaire", `/leads/${L.camille}`, { status: 200, contains: ["Complément reçu"] });

  console.log("\nRGPD : suppression de la demande de test (même logique que l'action serveur)");
  if (zoeLeadId) {
    const [zoe] = await remote.select({ contactId: leads.contactId }).from(leads).where(eq(leads.id, zoeLeadId));
    const erased = await eraseContact(
      { db: remote, storage: { configured: false, remove: async () => undefined }, report: (err) => record("RGPD : aucune anomalie", false, String(err)) },
      { id: seeded.ownerId, role: "proprietaire" },
      { contactId: zoe.contactId, confirm: DELETE_CONFIRMATION_WORD },
    );
    record("RGPD : contact effacé", erased.ok, erased.ok ? undefined : erased.error);
    await check(base, "propriétaire", `/leads/${zoeLeadId}`, { status: 404 });
    await check(base, "propriétaire", "/pipeline?q=Zo%C3%A9", { status: 200, contains: ["Aucune demande ne correspond à ces filtres"] });
    await check(base, "propriétaire", "/pipeline?suppression=ok", { status: 200, contains: ["Données du contact supprimées"] });
  }
}

async function employeeChecks(base: string, seeded: DemoSeedResult) {
  const L = seeded.leads;
  console.log("\nTableau de bord (employé)");
  await check(base, "employé", "/pipeline", { status: 200, contains: ["Léa", "Paul", "Nouvelle demande"], absent: ["Hugo", "À valider</span>"] });
  await check(base, "employé", "/leads/nouvelle", { status: 200, contains: ["Nouvelle demande", "La demande vous sera assignée"], absent: ["Assignée à"] });
  await check(base, "employé", `/leads/${L.lea}`, { status: 200, contains: ["Léa Garnier"], absent: ["Données personnelles", "Supprimer le contact"] });
  await check(base, "employé", `/leads/${L.lea}/export`, { status: 307, location: "/pipeline" });
  await check(base, "employé", `/leads/${L.hugo}`, { status: 404 });
  for (const page of ["/a-valider", "/agents", "/reglages", "/reglages/recapitulatif", "/indicateurs", "/indicateurs/ecarts", "/publicite"]) {
    await check(base, "employé", page, { status: 307, location: "/pipeline" });
  }
  await check(base, "employé", "/interventions", { status: 200 });
  // Agenda partagé : l'employé (ou l'assistant à distance) voit les créneaux de toute l'équipe.
  await check(base, "employé", "/agenda", { status: 200, contains: ["Noter un rendez-vous"] });
  // Contacts : seulement ceux de ses demandes, et seulement ses demandes (Sarah : 1, pas 2).
  await check(base, "employé", "/contacts", { status: 200, contains: ["Sarah Petit", "Léa Garnier"], absent: ["Hugo", "2 (dont 1 en cours)"] });
  await check(base, "employé", `/leads/${L["sarah-matelas"]}`, { status: 200, contains: ["Sarah Petit"], absent: ["Autres demandes de ce contact"] });
  await check(base, "employé", `/leads/${L.sarah}`, { status: 404 });
}

async function main(): Promise<number> {
  const secrets = { tokenSigningSecret: randomSecret(), optOutPepper: randomSecret() };
  process.env.APP_ENV = "test";
  process.env.TOKEN_SIGNING_SECRET = secrets.tokenSigningSecret;
  process.env.OPT_OUT_PEPPER = secrets.optOutPepper;

  console.log("Test de fumée : base neuve et données de démonstration…");
  const database = await openDemoDatabase(null);
  const seeded = await seedDemo(database.db);
  const remoteClient = postgres(database.server.url, { prepare: false, max: 1, fetch_types: false });
  const remote = drizzle(remoteClient, { schema: fullSchema }) as unknown as Db;

  let next: NextDev | null = null;
  const stopAll = async () => {
    await next?.stop();
    await remoteClient.end({ timeout: 2 }).catch(() => undefined);
    await database.close();
  };
  process.once("SIGINT", () => void stopAll().then(() => process.exit(130)));

  try {
    console.log("Démarrage de l'application (propriétaire)…");
    const owner = await startApp(database.server.url, seeded.ownerId, secrets);
    next = owner.next;
    await ownerChecks(owner.base, seeded, remote);
    scanLogs("propriétaire", owner.next);
    await owner.next.stop();

    console.log("\nDémarrage de l'application (employé)…");
    const employee = await startApp(database.server.url, seeded.employeeId, secrets);
    next = employee.next;
    await employeeChecks(employee.base, seeded);
    scanLogs("employé", employee.next);
  } catch (err) {
    record("démarrage", false, err instanceof Error ? err.message : String(err));
  } finally {
    await stopAll();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} vérifications réussies.`);
  if (failed.length > 0) {
    console.log("Échecs :");
    for (const f of failed) console.log(`  - ${f.name}${f.detail ? ` : ${f.detail}` : ""}`);
  }
  return failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`Test de fumée impossible : ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
