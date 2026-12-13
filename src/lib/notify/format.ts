import { z } from "zod";
import { isServiceKey, SERVICES } from "@/lib/domain";
import { sanitizeFirstName } from "@/lib/messaging/sanitize";
import { templateParam } from "./whatsapp";

/**
 * Notifications internes (WhatsApp, Telegram). Règle SPEC : uniquement le prénom, le service, le
 * montant et le lien — jamais le téléphone, l'email ni l'adresse. Alerte de rappel : la commune en
 * plus (décision du dirigeant du 5 décembre 2026), jamais l'adresse.
 *
 * Le type n'a AUCUN champ pour une coordonnée ; à l'exécution, les champs inconnus sont ignorés
 * et le prénom est filtré (un « prénom » contenant un numéro ou un email n'est pas affiché).
 */

export const NOTIFICATION_KINDS = [
  "lead_qualifie",
  "lead_a_completer",
  "lead_rejete",
  "validation_requise",
  "erreur_agent",
  "sortie_ia_invalide",
  "lead_doublon",
  "intervention_humaine",
  "lead_non_traite",
  /** Alerte de rappel : nouvelle demande du site ou de Meta, à rappeler vite. */
  "rappel_alerte",
  /** Relance : personne n'a encore rappelé. */
  "rappel_relance",
  /** Agent 2 : pré-devis calculé, à valider. */
  "devis_a_valider",
  /** Agent 2 : pas de prix automatique, une visite est à proposer. */
  "devis_visite",
  /** Agent 3 : devis sans réponse depuis 14 jours, dernier appel à passer. */
  "dernier_appel",
  /** Agent 3 : demande d'avis impossible, lien d'avis Google pas encore réglé. */
  "avis_sans_lien",
  /** Agent 5 : digest quotidien de la veille B2B. */
  "veille_digest",
  /** Purge RGPD mensuelle : nombre de contacts supprimés ou anonymisés. */
  "purge_rgpd",
  /** Rapport mensuel des écarts de prix (nombre de devis validés le mois précédent). */
  "rapport_ecarts",
  /** Agent 4 : rapport quotidien de la publicité Meta (5 lignes de chiffres). */
  "pub_rapport",
  /** Agent 4 : dépense du jour au-dessus du seuil. */
  "pub_depense",
  /** Agent 4 : coût par lead du jour au moins deux fois la moyenne des 7 jours. */
  "pub_cout_lead",
  /** Agent 4 : pub refusée ou en difficulté chez Meta. */
  "pub_refusee",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type InternalNotification = {
  kind: NotificationKind;
  firstName?: string | null;
  /** Clé du catalogue SERVICES ; une valeur inconnue n'est pas affichée telle quelle. */
  service?: string | null;
  amountCents?: number | null;
  /** Chemin dans le tableau de bord, ex. `/leads/<id>` ou `/a-valider`. */
  path: string;
  /**
   * Commune du lieu d'intervention (alerte de rappel, décision du dirigeant du 5 décembre 2026) :
   * jamais l'adresse. Une valeur qui ne ressemble pas à un nom de commune n'est pas affichée.
   */
  city?: string | null;
  /** Minutes écoulées depuis la réception (relance de rappel). */
  minutes?: number | null;
  /** Nombre d'éléments (digest de la veille). */
  count?: number | null;
  /** Rapport publicitaire : des chiffres seulement (aucun texte libre). */
  pub?: PubStats | null;
};

export type PubStats = {
  depenseCents: number;
  leads: number;
  qualifies: number;
  signes: number;
  /** Coût par signé sur 30 jours ; null sans signature. */
  coutParSigneCents: number | null;
};

export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, string> = {
  lead_qualifie: "Nouveau lead qualifié",
  lead_a_completer: "Lead à compléter",
  lead_rejete: "Lead rejeté",
  validation_requise: "Validation requise",
  erreur_agent: "Erreur d'un agent",
  sortie_ia_invalide: "Sortie IA invalide",
  lead_doublon: "Doublon possible",
  intervention_humaine: "Demande à traiter par une personne",
  lead_non_traite: "Lead non traité automatiquement",
  rappel_alerte: "Nouvelle demande : rappelez dans les 5 minutes",
  rappel_relance: "Toujours pas rappelé",
  devis_a_valider: "Pré-devis à valider",
  devis_visite: "Visite à proposer (pas de prix automatique)",
  dernier_appel: "Devis sans réponse : dernier appel à passer",
  avis_sans_lien: "Demande d'avis en attente : réglez le lien d'avis Google (Réglages > Société)",
  veille_digest: "Veille B2B : prospects du jour",
  purge_rgpd: "Purge RGPD du mois : contacts anciens supprimés ou anonymisés",
  rapport_ecarts: "Rapport du mois : écarts de prix et motifs de perte",
  pub_rapport: "Publicité Meta : résultats d'hier",
  pub_depense: "Publicité : dépense du jour au-dessus du seuil",
  pub_cout_lead: "Publicité : coût par lead du jour au moins deux fois la moyenne",
  pub_refusee: "Publicité : pub refusée ou en difficulté chez Meta",
};

/** Alertes qui concernent une vraie personne à rappeler : jamais préfixées « [SIMULATION] ». */
const REAL_PERSON_KINDS: readonly NotificationKind[] = ["rappel_alerte", "rappel_relance"];

/** Nom de commune affichable (lettres, espaces, tirets, apostrophes), sinon null. */
export function sanitizeCity(value: string | null | undefined): string | null {
  const v = (value ?? "").replace(/\s+/g, " ").trim();
  return /^[\p{L}][\p{L}'’ -]{0,59}$/u.test(v) ? v : null;
}

const NotificationSchema = z.object({
  kind: z.enum(NOTIFICATION_KINDS),
  firstName: z.string().max(200).nullish(),
  service: z.string().max(100).nullish(),
  amountCents: z.number().int().min(0).max(1_000_000_000).nullish(),
  city: z.string().max(200).nullish(),
  minutes: z.number().int().min(0).max(100_000).nullish(),
  count: z.number().int().min(0).max(10_000).nullish(),
  pub: z
    .object({
      depenseCents: z.number().int().min(0).max(1_000_000_000),
      leads: z.number().int().min(0).max(1_000_000),
      qualifies: z.number().int().min(0).max(1_000_000),
      signes: z.number().int().min(0).max(1_000_000),
      coutParSigneCents: z.number().int().min(0).max(1_000_000_000).nullable(),
    })
    .nullish(),
  path: z
    .string()
    .max(500)
    .regex(/^\/(?!\/)[A-Za-z0-9\-._~/?=&%#]*$/, "Chemin relatif attendu (ex. /leads/…)"),
});

/**
 * Montant en centimes => « 1 234,56 € » (calcul entier, sans flottant). Le signe est sorti
 * avant le calcul : un montant négatif (remise, avoir) donne « -12,50 € », jamais « -12,-50 € ».
 */
export function formatAmountEur(amountCents: number): string {
  const abs = Math.abs(amountCents);
  const grouped = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(Math.trunc(abs / 100));
  return `${amountCents < 0 ? "-" : ""}${grouped},${String(abs % 100).padStart(2, "0")}\u00a0€`;
}

function serviceLabel(service: string | null | undefined): string | null {
  if (!service) return null;
  return isServiceKey(service) ? SERVICES[service].label : "Autre service";
}

/** Ce que la notification affiche, filtré (champs vérifiés, prénom et commune nettoyés). */
type NotificationFacts = {
  title: string;
  firstName: string | null;
  service: string | null;
  city: string | null;
  minutes: number | null;
  amount: string | null;
  count: number | null;
  pub: PubStats | null;
  path: string;
};

function notificationFacts(n: InternalNotification, opts: { simulation?: boolean }): NotificationFacts {
  const data = NotificationSchema.parse(n);
  const prefix = opts.simulation && !REAL_PERSON_KINDS.includes(data.kind) ? "[SIMULATION] " : "";
  return {
    title: `${prefix}${NOTIFICATION_KIND_LABELS[data.kind]}`,
    firstName: sanitizeFirstName(data.firstName),
    service: serviceLabel(data.service),
    city: sanitizeCity(data.city),
    minutes: typeof data.minutes === "number" ? data.minutes : null,
    amount: typeof data.amountCents === "number" ? formatAmountEur(data.amountCents) : null,
    count: typeof data.count === "number" ? data.count : null,
    pub: data.pub ?? null,
    path: data.path,
  };
}

function costPerSigned(pub: PubStats): string {
  return pub.coutParSigneCents === null ? "pas encore de signature" : formatAmountEur(pub.coutParSigneCents);
}

/** Texte brut de la notification (pas de parse_mode : aucun balisage interprété). */
export function formatTelegramMessage(
  n: InternalNotification,
  appUrl: string,
  opts: { simulation?: boolean } = {},
): string {
  const f = notificationFacts(n, opts);
  const base = z.url().parse(appUrl).replace(/\/+$/, "");

  const lines = [f.title];
  if (f.firstName) lines.push(`Prénom : ${f.firstName}`);
  if (f.service) lines.push(`Service : ${f.service}`);
  if (f.city) lines.push(`Ville : ${f.city}`);
  if (f.minutes !== null) lines.push(`Reçue il y a ${f.minutes} min`);
  if (f.amount) lines.push(`Montant : ${f.amount}`);
  if (f.count !== null) lines.push(`Nombre : ${f.count}`);
  if (f.pub) {
    lines.push(`Dépense : ${formatAmountEur(f.pub.depenseCents)}`);
    lines.push(`Leads : ${f.pub.leads}`);
    lines.push(`Qualifiés : ${f.pub.qualifies}`);
    lines.push(`Signés : ${f.pub.signes}`);
    lines.push(`Coût par signé (30 jours) : ${costPerSigned(f.pub)}`);
  }
  lines.push(`${base}${f.path}`);
  return lines.join("\n");
}

/**
 * Variables du modèle WhatsApp des notifications internes (`notifications.whatsappModeleNotification`,
 * docs/whatsapp.md) : {{1}} = le titre, {{2}} = le détail sur une ligne (mêmes champs que Telegram,
 * jamais une coordonnée), bouton = le chemin dans le CRM sans la barre du début (l'adresse du CRM
 * est écrite dans le modèle chez Meta).
 */
export function formatWhatsAppNotification(
  n: InternalNotification,
  opts: { simulation?: boolean } = {},
): { bodyParams: [string, string]; urlSuffix: string } {
  const f = notificationFacts(n, opts);
  const parts: string[] = [];
  if (f.firstName) parts.push(f.firstName);
  if (f.service) parts.push(f.service);
  if (f.city) parts.push(f.city);
  if (f.minutes !== null) parts.push(`reçue il y a ${f.minutes} min`);
  if (f.amount) parts.push(f.amount);
  if (f.count !== null) parts.push(`nombre : ${f.count}`);
  if (f.pub) {
    parts.push(
      `dépense ${formatAmountEur(f.pub.depenseCents)}`,
      `leads ${f.pub.leads}`,
      `qualifiés ${f.pub.qualifies}`,
      `signés ${f.pub.signes}`,
      `coût par signé sur 30 jours : ${costPerSigned(f.pub)}`,
    );
  }
  const suffix = f.path.replace(/^\/+/, "");
  return {
    bodyParams: [templateParam(f.title, "Alerte", 120), templateParam(parts.join(", "), "voir le CRM", 300)],
    urlSuffix: suffix.length > 0 ? suffix : "accueil",
  };
}
