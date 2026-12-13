import { z } from "zod";

/**
 * Variables d'environnement. Seul endroit où l'on lit process.env.
 * Les secrets ne sont jamais journalisés : ne jamais logger le résultat de env().
 *
 * Toutes les variables sont optionnelles au chargement (tests, scripts) ;
 * `requireEnv()` lève une erreur explicite au moment où une valeur manque réellement.
 */
/** Variable vide (« NOM= ») = absente : une ligne laissée vide ne bloque pas toute l'application. */
function emptyAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());
}

const EnvSchema = z.object({
  APP_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
  APP_URL: z.url().default("http://localhost:3000"),
  /**
   * Adresse séparée du CRM (ex. https://albatre-crm.vercel.app), servie par la même application.
   * Absente : site et CRM partagent APP_URL. Voir src/lib/auth/hosts.ts.
   */
  CRM_URL: z.url().optional(),
  /**
   * Codes de validation du site (pas des secrets) : balise `google-site-verification` pour
   * Google Search Console (propriété « préfixe d'URL ») et `msvalidate.01` pour Bing Webmaster
   * Tools. Inutiles si le domaine est validé par un enregistrement DNS.
   */
  GOOGLE_SITE_VERIFICATION: z.string().trim().regex(/^[\w-]{10,100}$/).optional(),
  BING_SITE_VERIFICATION: z.string().trim().regex(/^[\w-]{10,100}$/).optional(),

  // Base de données (Supabase Postgres, région UE). Pooler en mode transaction => prepare: false.
  DATABASE_URL: z.string().optional(),
  /** Taille du pool de connexions (défaut 5). Mettre 1 avec la base locale de démonstration (PGlite). */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).optional(),
  /**
   * « 0 » : le pilote `postgres` ne charge pas les types inconnus (énumérations) par une
   * connexion séparée. Uniquement pour la base locale de démonstration (PGlite partage une
   * seule session entre toutes les connexions). Le schéma n'a aucun tableau d'énumérations.
   */
  DATABASE_FETCH_TYPES: z.enum(["0", "1"]).optional(),

  // Supabase
  NEXT_PUBLIC_SUPABASE_URL: z.url().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().optional(),
  SUPABASE_SECRET_KEY: z.string().optional(),
  SUPABASE_PHOTOS_BUCKET: z.string().default("photos"),

  // IA
  ANTHROPIC_API_KEY: z.string().optional(),

  // Meta (Lead Ads)
  META_APP_SECRET: z.string().optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  META_PAGE_ACCESS_TOKEN: z.string().optional(),
  META_GRAPH_VERSION: z.string().optional(),
  /** Jeton d'utilisateur système Meta (permission ads_read) : lecture des résultats publicitaires (agent 4). */
  META_ADS_ACCESS_TOKEN: z.string().optional(),
  /** Jeton de l'API Conversions (Gestionnaire d'événements > pixel) : envoi des étapes du CRM (agent 4). */
  META_CAPI_ACCESS_TOKEN: z.string().optional(),
  /** Code de l'outil de test des événements de Meta (essais seulement ; vide en production). */
  META_CAPI_TEST_EVENT_CODE: z.string().optional(),

  // Emails / SMS
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
  /** En staging : tout email sortant est redirigé vers cette boîte de test. */
  EMAIL_REDIRECT_TO: z.string().optional(),
  BREVO_API_KEY: z.string().optional(),
  SMS_SENDER: z.string().optional(),
  /** En staging : tout SMS sortant est redirigé vers ce numéro de test. */
  SMS_REDIRECT_TO: z.string().optional(),
  /**
   * Prospection B2B : envoi par la boîte de la société chez IONOS (SMTP), jamais par Resend
   * (sa politique interdit les emails non sollicités). Doc IONOS France vérifiée le
   * 13 décembre 2026 : `smtp.ionos.fr`, port 465 (SSL/TLS) ou 587 (STARTTLS), identifiant =
   * adresse email complète. Le mot de passe est celui de la boîte : secret.
   */
  SMTP_HOST: emptyAsUnset(z.string().trim().min(1)),
  SMTP_PORT: emptyAsUnset(z.coerce.number().int().min(1).max(65535)),
  SMTP_USER: emptyAsUnset(z.string().trim().min(1)),
  SMTP_PASSWORD: emptyAsUnset(z.string().min(1)),
  /** Expéditeur affiché (ex. « Albâtre <devis@albatre-nettoyage.fr> ») ; par défaut SMTP_USER. Même domaine que la boîte. */
  PROSPECTION_EMAIL_FROM: emptyAsUnset(z.string().trim().min(1)),
  /**
   * Lecture des réponses de prospection dans la même boîte (IMAP, mêmes identifiants que SMTP).
   * Doc IONOS France vérifiée le 13 décembre 2026 : `imap.ionos.fr`, port 993, SSL/TLS.
   * Absente : les réponses ne sont pas lues (rien d'autre ne change).
   */
  IMAP_HOST: emptyAsUnset(z.string().trim().min(1)),
  IMAP_PORT: emptyAsUnset(z.coerce.number().int().min(1).max(65535)),

  // Notifications internes
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  /** WhatsApp Business (API Cloud de Meta) : jeton d'utilisateur système, secret. */
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  /** Identifiant du numéro d'envoi WhatsApp (WhatsApp Manager > Numéros de téléphone). */
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),

  // Inngest
  INNGEST_EVENT_KEY: z.string().optional(),
  INNGEST_SIGNING_KEY: z.string().optional(),

  // Sentry
  SENTRY_DSN: z.string().optional(),
  NEXT_PUBLIC_SENTRY_DSN: z.string().optional(),
  /**
   * Environnement affiché par Sentry dans le navigateur (même valeur que APP_ENV).
   * Lu littéralement par src/lib/observability/public-env.ts (Next n'injecte une variable
   * NEXT_PUBLIC_* côté client que si elle est écrite en toutes lettres) ; déclarée ici pour
   * être validée côté serveur et documentée avec les autres.
   */
  NEXT_PUBLIC_APP_ENV: z.enum(["development", "test", "staging", "production"]).optional(),

  /**
   * TESTS DE BOUT EN BOUT ET DÉMONSTRATION LOCALE UNIQUEMENT : identifiant d'un utilisateur de la
   * table `users` considéré comme connecté, sans Supabase. Ignoré sauf si APP_ENV=test ET que
   * l'application ne tourne pas en build de production (NODE_ENV !== "production").
   * Ne jamais définir en staging ni en production.
   */
  E2E_AUTH_USER_ID: z.uuid().optional(),

  // Secrets applicatifs
  /** Signature HMAC des liens (mini-formulaire de complément, désinscription). >= 32 caractères. */
  TOKEN_SIGNING_SECRET: z.string().min(32).optional(),
  /** Poivre pour hacher emails/téléphones de la liste d'opposition. Ne jamais changer en production. */
  OPT_OUT_PEPPER: z.string().min(16).optional(),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

export function env(): Env {
  if (!cached) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      // On ne logge que les noms des variables fautives, jamais leurs valeurs.
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Variables d'environnement invalides : ${names}`);
    }
    cached = parsed.data;
  }
  return cached;
}

type OptionalKeys = {
  [K in keyof Env]-?: undefined extends Env[K] ? K : never;
}[keyof Env];

/** Renvoie une variable obligatoire pour l'opération en cours, ou lève une erreur claire. */
export function requireEnv<K extends OptionalKeys>(name: K): NonNullable<Env[K]> {
  const value = env()[name];
  if (value === undefined || value === null || value === "") {
    throw new Error(`Variable d'environnement manquante : ${name}`);
  }
  return value as NonNullable<Env[K]>;
}

export function isProduction(): boolean {
  return env().APP_ENV === "production";
}

/** Réinitialise le cache (tests uniquement). */
export function __resetEnvForTests(): void {
  cached = undefined;
}
