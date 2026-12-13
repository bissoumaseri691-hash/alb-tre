# Architecture

Une seule application Next.js 16 et une seule base Postgres (Supabase, UE) : chaque agent lit et écrit dans le même CRM, ce qui permet d'apprendre des résultats réels (SPEC « Stack technique et principes »). Règles de code : [`CLAUDE.md`](../CLAUDE.md).

## 1. Principes

1. **Workflow d'abord** : chaque agent est une suite d'étapes typées. L'IA remplit des champs (JSON validé par Zod) ; le code décide de l'étape suivante.
2. **Injection de dépendances** : la logique métier reçoit `db`, client IA, géocodeur, fournisseurs d'envoi et horloge en paramètres ; elle est testée avec des faux (aucun réseau dans les tests). Seules les routes, les fonctions Inngest et les scripts construisent les vraies dépendances.
3. **La base est la source de vérité** : on écrit l'événement en base (`lead_events`), puis on émet l'événement Inngest.
4. **Idempotence partout** (§4) et **coupe-circuits** (§5).
5. **Le texte client est une donnée**, jamais une instruction.

## 2. Modules

| Dossier | Rôle | Dépend de |
| --- | --- | --- |
| `src/lib/domain` | Vocabulaire métier : statuts, motifs, catalogue des services et champs requis, agents, rôles | — |
| `src/lib/env.ts` | Seule lecture de `process.env` (validée par Zod). Deux exceptions documentées dans le code, pour des valeurs que Next.js remplace à la compilation : `NEXT_PUBLIC_*` côté navigateur (`src/lib/observability/public-env.ts`) et `NODE_ENV` pour la garde de la connexion de test (`src/lib/auth/e2e.ts`, §7) | — |
| `src/lib/settings` | Réglages en base (identité, interrupteurs, IA, collecte, horaires, notifications) | db |
| `src/db` | Schéma Drizzle (18 tables, RLS), relations, connexion (`getDb`), base de test PGlite | — |
| `src/lib/crm` | Contacts, leads, lieu d'intervention de chaque demande, événements, transitions de statut, normalisation email/téléphone | db |
| `src/lib/geo` | Géocodage Géoplateforme (BAN), distance, zone desservie | db, réseau injecté |
| `src/lib/ai` | Appel Claude structuré (Zod, une seule nouvelle tentative), coût, plafond mensuel | db, client IA injecté, agents |
| `src/lib/agents` | Interrupteurs, mode simulation, journal `agent_runs` | db, settings |
| `src/lib/messaging` | Modèles, rendu, mention IA, opposition, consentement, envoi idempotent (Resend, Brevo), liens signés | db, fournisseurs injectés |
| `src/lib/notify` | Notifications Telegram (prénom, service, montant, lien) | db, client injecté |
| `src/lib/recap` | Email récapitulatif du matin aux propriétaires : heure et fuseau des réglages, contenu (prénom, prestation, statut, lien), envoi une fois par jour, journal dans `messages` | db, fournisseur d'email injecté |
| `src/lib/meta` | Signature webhook, API Graph, correspondance des champs | réseau injecté |
| `src/lib/auth` | Supabase Auth, session, rôles, double facteur | Supabase |
| `src/lib/storage` | Photos (bucket privé, liens signés) | Supabase |
| `src/lib/observability` | `captureError`, masquage des données personnelles, options Sentry | Sentry (facultatif) |
| `src/inngest` | Client et événements typés, dépendances réelles (`deps.ts`), outils d'étape, file « À valider » (`validation.ts`), récapitulatif du matin (`recap.ts`, toutes les 15 minutes), liste des fonctions servies par `/api/inngest` | `src/agents/collecte`, `lib/approvals`, `lib/recap` |
| `src/agents/collecte` | Agent 1 : pipeline et fonctions Inngest (`functions.ts`) | tout ce qui précède |
| `src/lib/pricing` | Moteur de prix, fonction pure | phase 2 |
| `src/app` | Routes : pages publiques, authentification, tableau de bord, API | — |

## 3. Flux de l'agent 1 (collecte et qualification)

```
Meta (formulaire instantané)                 Site (/demande — vague 2)
        │ webhook leadgen                              │ formulaire validé par Zod
        ▼                                              │ photos -> bucket privé
POST /api/webhooks/meta                                │
  - signature X-Hub-Signature-256                      │
  - événement collecte/meta.leadgen                    │
    id = meta-leadgen-<leadgen_id>                     │
        │                                              │
        ▼                                              ▼
Inngest : lecture du lead (API Graph) ──► ingestIncomingLead (CRM)
                                           - contrainte unique (source, source_ref)
                                           - rapprochement du contact (email, puis téléphone)
                                           - lieu saisi (adresse, code postal, ville) sur la DEMANDE
                                           - lead_events « reçu », puis collecte/lead.recu
                                                        │
                                                        ▼
                               Inngest : qualification (agent « collecte »)
   1. coupe-circuit : getAgentControl("collecte") — arrêt si l'agent ne peut pas tourner
   2. doublon ouvert ? -> notification « lead_doublon », décision humaine
   3. géocodage (BAN) du lieu de la demande + zone -> updateLeadLocation (lead_events « geocode ») ;
      hors zone -> statut rejete (hors_zone) + modèle « refus_hors_zone »
   4. extraction IA (modèle de tri, JSON Zod, journal agent_runs) ; sortie invalide deux fois
      -> « sortie_ia_invalide », traitement humain
   5. tri : candidature, démarchage, hors service, spam -> rejete avec motif
   6. champs requis du service (SERVICES[service].required) :
      - il en manque -> a_completer + UN message « complement_infos » (lien /completer/<jeton>)
        -> attente (délai réglable) -> UNE relance « relance_complement » au maximum
      - fiche complète -> qualifie + collecte/lead.qualifie (déclenche l'agent 2) + Telegram
                                                        ▲
                     /completer/<jeton> (vague 2) ──────┘ collecte/complement.recu -> réévaluation
```

Chaque message sortant passe par `sendTemplatedMessage` : retrait de toute mention « Assistant automatique » (décision du 13 décembre 2026), contrôle de l'opposition et du consentement, plage horaire des SMS, modèle pré-approuvé ou file « À valider », mode simulation, clé d'idempotence.

**Lieu d'intervention : par demande, pas par contact.** Un même contact (syndic, marchand de biens, artisan) peut demander des nettoyages sur plusieurs sites. Le contrôle de zone et la distance se lisent donc sur la demande (`src/lib/crm/location.ts`) :

- `ingestIncomingLead` écrit le lieu saisi sur la demande (`leads.address_raw`, `postcode`, `city`) ;
- `updateLeadLocation` enregistre le résultat du géocodage sur la demande (`address_label`, `citycode`, `lat`, `lng`, `distance_km`), le recopie sur la fiche contact — qui ne garde que la **dernière adresse connue** — et écrit l'événement `geocode` { distanceKm, citycode } (jamais l'adresse complète). Rejouée avec le même résultat, elle n'écrit rien ;
- `updateLeadDetails` accepte `addressRaw`, `postcode` et `city` (saisis par une personne ou par le client dans le formulaire de complément) ; si l'un d'eux change, le géocodage précédent est remis à vide : `leads.lat` vide = demande à géocoder ;
- pipeline : ville et distance de la demande ; à défaut de tout lieu sur la demande, celles du contact.

`leads.qualified_at` garde la date de la **première** qualification (base de l'indicateur « délai de qualification »), même si la demande est requalifiée plus tard.

## 4. Idempotence (rien n'est créé ni envoyé deux fois)

| Niveau | Mécanisme |
| --- | --- |
| Entrée | Contrainte unique `leads (source, source_ref)` : un webhook rejoué ne crée pas de second lead |
| Événements | Identifiant Inngest déterministe (`meta-leadgen-<leadgen_id>`, `<événement>-<leadId>`) : Inngest ignore un doublon reçu dans les 24 heures |
| Étapes | `step.run` : une étape réussie n'est pas réexécutée quand la fonction est reprise après une erreur |
| Sorties | `messages.idempotency_key` unique (ex. `<leadId>:complement_infos:<canal>`) ; prise en charge atomique avant l'appel au fournisseur, qui reçoit aussi la clé |
| Contacts | Un seul contact par email : verrous consultatifs dans `findOrCreateContact`, index unique partiel `contacts (email_normalized)` en dernier recours — une violation d'unicité est absorbée (point de sauvegarde) et la fiche existante relue |
| Statuts | `changeLeadStatus` refuse une transition non autorisée (`ALLOWED_TRANSITIONS`) ; déjà dans le statut demandé : sans effet |

Données minimales dans Inngest : les événements ne portent que des identifiants ; les étapes ne renvoient que des identifiants et des statuts (Inngest conserve les sorties d'étapes), jamais de coordonnées.

## 5. Coupe-circuits

| Interrupteur | Réglage | Effet |
| --- | --- | --- |
| Mode simulation global | `agents.simulationGlobale` (**activé par défaut**) | Tout est écrit en base, rien n'est envoyé (`messages.status = simule`) |
| Interrupteur d'agent | `agents.agents.<agent>.actif` | Agent arrêté |
| Simulation d'agent | `agents.agents.<agent>.simulation` | Simulation pour cet agent seulement |
| Agent critique | `agents.agents.<agent>.critique` | Continue au-delà du plafond IA |
| Plafond IA mensuel | `ia.plafondMensuelEur` (50 € par défaut) | Au-delà, les agents non critiques s'arrêtent (`plafond_ia_atteint`) |
| Modèle non approuvé | `templates.approved_at` vide | Le message attend dans la file « À valider » |

`getAgentControl` (`src/lib/agents`) calcule ces règles ; chaque fonction l'appelle **avant** toute action.

## 6. Fiabilité et observabilité

- **Reprises** : 3 tentatives par étape avec délai croissant (Inngest) ; échec final → ligne `erreur` dans `agent_runs`, alerte Telegram « erreur_agent », visible dans l'écran *Agents*.
- **Journal des agents** (`agent_runs`) : chaque appel IA (entrée, sortie, modèle, jetons, coût en micro-euros, durée, statut). Conservation 12 mois.
- **Historique** (`lead_events`) : chaque étape d'une demande, avec son auteur (agent, humain, système).
- **Erreurs** (`src/lib/observability`) :
  - `captureError(err, contexte)` masque le message, la pile et le contexte (emails, téléphones français et E.164, IP, jetons des liens publics, clés d'API connues, mots de passe des chaînes de connexion, clés sensibles comme `email`, `phone`, `address`, `rawPayload`), écrit une ligne `console.error` masquée et l'envoie à Sentry si un DSN est configuré ;
  - Sentry (`@sentry/nextjs` 11) : `src/instrumentation.ts` (`register`, `onRequestError`), `src/instrumentation-client.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`, `src/app/global-error.tsx` ;
  - collecte coupée (`dataCollection` : ni utilisateur, ni cookies, ni corps HTTP, ni paramètres d'URL, ni variables locales, ni prompts IA), `beforeSend` / `beforeBreadcrumb` / `beforeSendLog` masquent le reste ; pas de traçage de performance ni de Session Replay ;
  - `environment` = `APP_ENV` (navigateur : `NEXT_PUBLIC_APP_ENV`) ; source maps envoyées au build puis supprimées (jamais servies).

## 7. Sécurité

- Row Level Security sur toutes les tables, sans politique : l'API REST de Supabase est fermée ; le serveur Next.js accède directement à Postgres et vérifie les rôles dans chaque action et route.
- `src/proxy.ts` (remplace `middleware.ts` en Next.js 16) : rafraîchit la session et redirige vers `/connexion` ; contrôle optimiste, l'autorisation réelle est côté serveur.
- Propriétaire : double facteur (TOTP, niveau `aal2`) obligatoire. Employé : demandes assignées seulement.
- **Cookies de session** (`src/lib/auth/cookie-options.ts`) : tous les parcours d'authentification sont côté serveur (Server Actions, Route Handlers, proxy), donc chaque cookie Supabase est écrit `HttpOnly` (illisible par un script de la page), `SameSite=Lax` et `Secure` — toujours en production et en staging, ailleurs seulement si `APP_URL` est en HTTPS. Par défaut `@supabase/ssr` écrit `httpOnly: false` ; les attributs sont donc imposés deux fois : option `cookieOptions` de la librairie, puis réécriture au moment d'écrire chaque cookie (client serveur et proxy). Conséquence : le client navigateur (`createSupabaseBrowserClient`) ne voit jamais la session et ne doit servir à aucun appel authentifié.
- **Connexion de test** (`src/lib/auth/e2e.ts`) — tests de bout en bout (Playwright) et démonstration locale, sans projet Supabase. L'utilisateur `E2E_AUTH_USER_ID` de la table `users` est considéré comme connecté (niveau `aal2`) : `getCurrentUser()` lit cette ligne sans appeler Supabase, le proxy laisse passer les requêtes sans session et `/deconnexion` renvoie vers `/connexion`. Garde (`resolveE2eUserId`, table de vérité testée) — les trois conditions sont nécessaires :
  1. `NODE_ENV !== "production"` : lu littéralement, donc remplacé par Next.js à la compilation ; dans toute application construite par `next build` (staging, production, `next start`) ce chemin est du code mort, quelles que soient les variables présentes à l'exécution. Les tests de bout en bout tournent donc sur `next dev` ;
  2. `APP_ENV === "test"` ;
  3. `E2E_AUTH_USER_ID` défini (uuid).

  Le compte doit exister dans `users` **et** être actif, sinon personne n'est connecté (aucun repli sur une session Supabase) ; rôle et droits restent ceux de la ligne `users`. Ne jamais définir `E2E_AUTH_USER_ID` en staging ni en production. Dans ce mode, les actions qui appellent Supabase (double facteur, changement de mot de passe) lèvent une erreur explicite.
- Webhook Meta authentifié par signature HMAC ; liens clients signés (HMAC) et à durée limitée ; liste d'opposition hachée avec poivre secret.
- En-têtes de sécurité (`next.config.ts`) : `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`.

## 8. Interface et PWA

- Système de design neutre (`src/app/globals.css`) : variables CSS (`--brand`, `--card`, `--danger`…) exposées à Tailwind (`bg-brand`, `bg-card`…) et quelques composants (`.card`, `.btn` + `.btn-primary`, `.input`, `.label`, `.badge`) ; police système (aucun téléchargement).
- Pages publiques (`src/app/(public)/`) : en-tête au nom de la société et couleur principale lus dans les réglages (repli neutre si la base est indisponible), lien vers `/confidentialite`.
- PWA : `src/app/manifest.ts` (démarrage sur `/pipeline`, affichage autonome), icônes générées par `icon.tsx` et `apple-icon.tsx`. Nom d'application générique : le nom de la société est un réglage, le manifeste est généré au build.
- Indexation désactivée par défaut (`robots: noindex`) ; `/confidentialite` est indexable.
