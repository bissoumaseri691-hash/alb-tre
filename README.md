# Albatre — écosystème IA pour une société de nettoyage

Application unique (Next.js + Postgres) qui fait entrer les demandes de nettoyage, les qualifie, prépare un pré-devis puis confie le contact final à un humain. Aucune IA n'appelle un client, ne fixe un prix ni n'envoie un devis sans validation humaine.

- **Source de vérité fonctionnelle** : [`SPEC.md`](SPEC.md) (cahier des charges).
- **Règles et conventions de code** : [`CLAUDE.md`](CLAUDE.md) et [`AGENTS.md`](AGENTS.md).
- **Documentation** : [`docs/`](docs/) (architecture, déploiement, conformité, RGPD, Meta Lead Ads).

## Ce que fait le système

Cinq agents autour d'un CRM unique (SPEC, « Contexte et objectifs ») :

| Agent | Rôle | Phase |
| --- | --- | --- |
| 1. Collecte et qualification | Reçoit les demandes (Meta Lead Ads, formulaire du site), géocode l'adresse, extrait les champs avec l'IA, demande les informations manquantes, classe la demande | 1 (en cours) |
| 2. Pré-devis | Prix calculé par une grille (jamais par l'IA), texte rédigé par l'IA, validation humaine, PDF | 2 |
| 3. Relances et avis | Relances J+2/J+7/J+14, demande d'avis Google après chaque mission | 3 |
| 4. Publicité Meta | Lecture des résultats, rapport quotidien, propositions validées par l'humain | 4 |
| 5. Veille B2B | Prospects professionnels issus de sources publiques officielles | 5 |

Garde-fous permanents : file « À valider » pour tout message non pré-approuvé, interrupteur et mode simulation par agent, plafond de coût IA mensuel, journal de chaque appel IA (`agent_runs`), mention « Assistant automatique de … » sur chaque message automatique, données personnelles masquées dans les journaux et dans Sentry.

### État d'avancement

| Élément | État |
| --- | --- |
| Fondations : schéma (16 tables, RLS), migrations, réglages en base, CI, Sentry, PWA | Fait |
| Connexion de l'équipe avec double facteur (TOTP) : `/connexion`, `/mfa/*` | Fait |
| Briques de l'agent 1 : géocodage, CRM, messages et opposition, IA structurée, Telegram, webhook Meta (`/api/webhooks/meta`), `/desinscription`, `/confidentialite` (projet) | Fait |
| Formulaire du site `/demande`, mini-formulaire `/completer/[jeton]`, workflows Inngest (`/api/inngest`), pipeline de l'agent 1 | Fait (testé hors navigateur) |
| Tableau de bord : `/a-valider`, `/pipeline`, `/leads/[id]`, `/interventions`, `/indicateurs`, `/agents`, `/reglages` | **Phase 1, vague 2 (à venir)** |

Tant que la vague 2 n'est pas livrée, `/` redirige vers `/pipeline`, qui n'existe pas encore (page 404 après connexion).

## Prérequis

- Node.js 24 (≥ 22 accepté) et pnpm 11 (version fixée par le champ `packageManager` de `package.json` ; `corepack enable` suffit).
- Un compte [Supabase](https://supabase.com) (le plan gratuit suffit pour démarrer, voir les limites de sauvegarde dans [`docs/deploiement.md`](docs/deploiement.md)).
- Pour les fonctions réelles : clés Anthropic, Resend (domaine authentifié), Brevo (SMS), un bot Telegram, une app Meta. Aucune n'est nécessaire pour les tests.

## Installation pas à pas (poste de développement)

### 1. Dépendances

```bash
pnpm install
cp .env.example .env.local   # puis remplir .env.local (jamais versionné)
```

### 2. Projet Supabase (région UE)

1. Créer un projet sur supabase.com en choisissant une **région de l'Union européenne** (par exemple Paris `eu-west-3` ou Francfort `eu-central-1`). La région ne peut plus être changée ensuite.
2. **Double facteur (TOTP)** : il est activé par défaut sur tous les projets (documentation Supabase « TOTP MFA »). Vérifier dans *Authentication* > réglages *Multi-Factor* que le facteur TOTP est bien autorisé. Le code exige le TOTP pour le propriétaire (niveau `aal2`).
3. **Stockage des photos** : *Storage* > *New bucket* > nom `photos`, **Public : désactivé** (bucket privé ; les photos ne sont servies que par des liens signés temporaires).
4. **Chaîne de connexion** : bouton *Connect* en haut du tableau de bord > *Transaction pooler* (port `6543`). Copier l'URL dans `DATABASE_URL` en remplaçant le mot de passe (encoder les caractères spéciaux). Le code désactive les requêtes préparées (`prepare: false`), comme l'exige ce mode.
5. **Clés** : *Settings* > *API Keys* : `NEXT_PUBLIC_SUPABASE_URL`, la clé **publishable** (`sb_publishable_…`, publique) dans `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, la clé **secret** (`sb_secret_…`, serveur uniquement, contourne la RLS) dans `SUPABASE_SECRET_KEY`.
6. *Authentication* > *URL Configuration* : *Site URL* = `APP_URL` (`http://localhost:3000` en local) et ajouter `http://localhost:3000/auth/callback` aux URL de redirection. Modèles d'email « Reset password » et « Invite user » à adapter : voir l'en-tête de [`src/app/auth/callback/route.ts`](src/app/auth/callback/route.ts).

Toutes les tables ont la Row Level Security activée sans politique : l'API REST publique de Supabase ne peut rien lire. Les accès passent par le serveur Next.js.

### 3. Variables d'environnement

Remplir `.env.local` à partir de [`.env.example`](.env.example) (chaque variable y est commentée). Minimum pour démarrer : `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `TOKEN_SIGNING_SECRET`, `OPT_OUT_PEPPER`.

Générer les secrets applicatifs :

```bash
openssl rand -base64 48   # TOKEN_SIGNING_SECRET
openssl rand -base64 24   # OPT_OUT_PEPPER (ne plus jamais le changer en production)
```

### 4. Base de données

```bash
pnpm db:migrate                 # applique les migrations du dossier drizzle/
pnpm db:seed                    # réglages par défaut, zone desservie, modèles de messages (idempotent)
pnpm user:create-owner -- --email dirigeant@exemple.fr --name "Prénom Nom"
```

`db:seed` peut être relancé sans risque : il n'ajoute que ce qui manque et n'écrase jamais un réglage modifié. Au départ, le **mode simulation global est activé** : rien n'est envoyé tant que le propriétaire ne l'a pas désactivé.

`user:create-owner` affiche **une seule fois** un mot de passe temporaire. Se connecter sur `/connexion` : le propriétaire est conduit à l'enrôlement TOTP (`/mfa/enroler`) puis à la vérification du code à chaque connexion. Changer ensuite le mot de passe temporaire (lien « Mot de passe oublié » ou `/mot-de-passe/nouveau`). Options : `--role employe`, `--invite`, `--reset-password`, `--reset-mfa` (voir l'en-tête de [`scripts/create-owner.ts`](scripts/create-owner.ts)).

### 5. Lancer l'application

```bash
pnpm dev                                                    # http://localhost:3000
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest   # autre terminal : workflows
```

(`pnpm inngest:dev` fait la même chose si `inngest-cli` est installé globalement.) Le serveur Inngest local s'ouvre sur http://localhost:8288. Avec `INNGEST_DEV=1` dans `.env.local`, le SDK l'utilise au lieu d'Inngest Cloud. La route `/api/inngest` sert les fonctions de l'agent 1 et de la file « À valider » (`src/inngest/functions.ts`).

## Démonstration locale

Pour voir l'application sans aucun compte externe : `pnpm demo` (données fictives, aucun message envoyé), puis http://127.0.0.1:3000. Options `--port`, `--reset`, `--as employe`. Test de fumée de toutes les routes : `pnpm smoke`. Détails : [`docs/demo-locale.md`](docs/demo-locale.md).

## Notifications Telegram

1. Dans Telegram, ouvrir **@BotFather**, envoyer `/newbot`, choisir un nom et un identifiant : BotFather répond avec le **jeton du bot**. Le mettre dans `TELEGRAM_BOT_TOKEN` (c'est un mot de passe : ne jamais le partager ni le mettre dans le code).
2. Chaque membre de l'équipe ouvre une conversation avec le bot et envoie `/start`.
3. Récupérer son identifiant de conversation : ouvrir `https://api.telegram.org/bot<JETON>/getUpdates` dans un navigateur (sans capture d'écran : l'URL contient le jeton) et relever `message.chat.id`.
4. Renseigner cet identifiant sur le compte de la personne (colonne `users.telegram_chat_id`) : depuis l'écran *Réglages*, onglet *Utilisateurs*.

Les messages Telegram ne contiennent que le prénom, le service, le montant et un lien ; jamais le téléphone ni l'adresse.

## Meta Lead Ads

Configuration de l'app Meta, du webhook `leadgen`, des permissions et du formulaire instantané (avec la case de consentement) : [`docs/meta-lead-ads.md`](docs/meta-lead-ads.md).

## Suivi des erreurs (Sentry)

Désactivé tant que `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` sont vides. Pour l'activer : créer l'organisation Sentry dans la **région UE** (stockage à Francfort, non modifiable ensuite), un projet Next.js, puis renseigner les deux DSN. Les emails, téléphones, jetons et corps de requêtes sont masqués avant envoi ([`src/lib/observability`](src/lib/observability)). Pour des piles d'appel lisibles en production, ajouter `SENTRY_ORG`, `SENTRY_PROJECT` et `SENTRY_AUTH_TOKEN` aux variables de **build** de Vercel.

Dans le code, signaler une erreur avec `captureError(err, { contexte })` de `@/lib/observability`.

## Application mobile (PWA)

Le tableau de bord s'installe sur le téléphone (Android : menu *Installer l'application* ; iPhone : *Partager* > *Sur l'écran d'accueil*) et s'ouvre sur le pipeline. Le nom de l'application installée est générique (« Albatre — Gestion des demandes ») car le manifeste est généré au build alors que le nom de la société est un réglage en base ; pour le changer, modifier [`src/app/manifest.ts`](src/app/manifest.ts) et le monogramme dans [`src/app/icon.tsx`](src/app/icon.tsx).

## Staging et production

Deux environnements séparés (deux projets Supabase, deux jeux de variables Vercel), **jamais de vraies données clients en staging** : comptes de test Meta, emails et SMS redirigés vers une boîte et un numéro de test (`EMAIL_REDIRECT_TO`, `SMS_REDIRECT_TO`). Procédure complète, régions, sauvegardes et test de restauration : [`docs/deploiement.md`](docs/deploiement.md).

## Vérifications

```bash
pnpm check        # lint + typage + tests (comme l'intégration continue)
pnpm lint
pnpm typecheck    # next typegen && tsc --noEmit
pnpm test         # Vitest ; base Postgres en mémoire (PGlite), aucun service externe
pnpm build        # build de production
```

L'intégration continue ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) exécute lint, typage, tests et build à chaque push et pull request, sans aucun secret.

## Documentation

| Document | Contenu |
| --- | --- |
| [`docs/architecture.md`](docs/architecture.md) | Modules, flux de l'agent 1, idempotence, coupe-circuits, observabilité |
| [`docs/deploiement.md`](docs/deploiement.md) | Vercel + Inngest Cloud, régions UE, staging/production, sauvegardes et restauration |
| [`docs/conformite.md`](docs/conformite.md) | Chaque règle de conformité du cahier des charges et le code qui la garantit |
| [`docs/registre-traitements.md`](docs/registre-traitements.md) | Projet de registre des traitements (RGPD) |
| [`docs/sous-traitants.md`](docs/sous-traitants.md) | Sous-traitants, régions, accords de traitement à vérifier |
| [`docs/meta-lead-ads.md`](docs/meta-lead-ads.md) | Mise en place de Meta Lead Ads |

La politique de confidentialité publiée sur `/confidentialite` est un **projet à faire relire par un professionnel** avant la mise en production.
