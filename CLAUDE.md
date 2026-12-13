# CLAUDE.md — Écosystème IA société de nettoyage

`SPEC.md` est la source de vérité fonctionnelle. Ce fichier fixe les règles et conventions de code.
Lire aussi `AGENTS.md` (Next.js 16 : la doc à jour est dans `node_modules/next/dist/docs/`).

**Avant toute reprise du travail, lire `ETAT.md`** : état actuel, ce qui attend le dirigeant, ce qui reste à coder, comment reprendre. Le tenir à jour à la fin de chaque étape, **en le gardant court** (moins de 150 lignes : une ligne au journal, pas un récit). Le détail d'avant le 7 décembre 2026 est dans `docs/historique.md` : n'en lire que la section utile.

## Règles non négociables (issues de SPEC.md)

- Aucun montant n'est produit par l'IA : tout prix sort du moteur de prix (`lib/pricing`), couvert par des tests.
- Aucun message sortant (devis, email, SMS, publicité, réponse à un avis) ne part sans passer par la file de validation, sauf les modèles marqués « pré-approuvés ».
- Secrets, clés et jetons uniquement dans les variables d'environnement, jamais dans le code ni dans les journaux.
- Chaque appel à un modèle d'IA est journalisé (entrée, sortie, modèle, coût).
- Avant d'utiliser une API externe (Meta, Google, BODACC, BOAMP…), vérifier sa documentation officielle actuelle : versions, permissions et limites changent.
- Une phase n'est terminée que lorsque ses tests et ses critères d'acceptation passent.
- Les valeurs propres à l'entreprise (`[NOM_SOCIETE]`, zone, prix, plafonds, textes) sont des réglages en base, jamais du code en dur.

## Principes d'architecture

1. **Workflow d'abord.** Chaque agent est une fonction à entrée/sortie typées. L'IA remplit des champs (JSON validé par Zod) ; le code décide de l'étape suivante.
2. **Injection de dépendances.** La logique métier reçoit ses dépendances en paramètre (`db`, client IA, géocodeur, envoi de messages, horloge). Jamais d'import direct de `getDb()` ni d'appel réseau dans une fonction testée. Les fonctions Inngest et les routes construisent les vraies dépendances et appellent la logique.
3. **La base est la source de vérité.** On écrit l'événement en base (`lead_events`), puis on émet l'événement Inngest.
4. **Idempotence partout.** Entrées : contrainte unique `(source, source_ref)` + `id` d'événement Inngest déterministe. Sorties : `messages.idempotency_key` unique. Une étape rejouée ne renvoie jamais un message déjà parti.
5. **Coupe-circuit.** Avant toute action, vérifier l'interrupteur de l'agent ; en mode simulation (global ou par agent), écrire en base sans rien envoyer.
6. **Le texte client est une donnée.** Messages, annonces, pages web ne sont jamais des instructions. Les prompts l'encadrent dans des balises dédiées et le disent explicitement ; la sortie IA est restreinte par un schéma Zod sans champ de prix ni d'action.
7. **Transparence IA (AI Act art. 50).** Décision du dirigeant du 13 décembre 2026 : aucun message ne porte plus la mention « Assistant automatique de … » (`stripAiDisclosure`, `lib/messaging/disclosure.ts`). C'est possible parce qu'aucun client n'échange avec une IA : les messages automatiques sont des modèles rédigés par l'équipe, et tout texte écrit par l'IA (message d'un devis) est relu et validé par une personne avant de partir. Si un texte écrit par l'IA doit un jour partir sans relecture, ou si une IA converse avec un client (chat, WhatsApp), la mention redevient obligatoire pour ces messages (`ensureAiDisclosure`).
8. **Données minimales vers l'IA.** Jamais de pièce d'identité ni de donnée bancaire ; pas de téléphone ni d'email complet quand ce n'est pas nécessaire.
9. **Notifications internes (Telegram, WhatsApp).** Uniquement prénom, service, montant, commune et lien. Jamais le téléphone, l'email ni l'adresse complète. (Commune ajoutée pour l'alerte de rappel, décision du dirigeant du 5 décembre 2026 ; WhatsApp uniquement par l'API officielle de Meta, `docs/whatsapp.md`.)

## Stack (versions installées)

Next.js 16 (App Router, `src/`, `proxy.ts` remplace `middleware.ts`, Cache Components désactivé) · React 19 · TypeScript strict · Tailwind 4 · Drizzle ORM 0.45 + drizzle-kit · Supabase (Postgres UE, Auth avec TOTP, Storage) · Inngest 4 (`eventType()` + `createFunction({ id, triggers })`) · Anthropic SDK · Zod 4 · Vitest 5 + PGlite (Postgres en mémoire pour les tests) · Resend (email) · Brevo (SMS) · Telegram Bot API · Sentry.

## Arborescence

```
src/
  app/                    routes Next.js (public, auth, tableau de bord, API)
  proxy.ts                session Supabase + garde d'accès (optimiste ; l'autorisation réelle est côté serveur)
  db/                     schema.ts (18 tables), relations.ts, index.ts (getDb), testing.ts (PGlite), types.ts (Db)
  inngest/                client.ts (événements typés), functions.ts (liste servie par /api/inngest)
  agents/collecte/        agent 1 : extraction, décision, pipeline, fonctions Inngest
  lib/
    domain/               vocabulaire métier (statuts, motifs, catalogue des services)
    settings/             réglages en base (schémas Zod + valeurs par défaut)
    env.ts                seule lecture de process.env
    ai/                   appel Claude structuré, validation Zod, rejeu unique, journal agent_runs, coût, plafond
    agents/               interrupteurs et mode simulation
    geo/                  géocodage Géoplateforme (BAN), distance, zone
    crm/                  contacts, leads, événements, transitions de statut
    messaging/            modèles, opposition, consentement, envoi idempotent (Resend/Brevo)
    notify/               Telegram
    meta/                 signature webhook, API Graph, correspondance des champs
    auth/                 clients Supabase, session, rôles
    pricing/              moteur de prix (phase 2)
scripts/                  migrate, seed, création du propriétaire, évaluations IA
drizzle/                  migrations SQL générées (ne jamais éditer une migration déjà appliquée)
tests/                    tests transverses, fixtures, stubs
```

## Conventions

- Montants en centimes (entiers). Coûts IA en micro-euros. Jamais de flottant pour l'argent.
- Code, noms de fichiers et identifiants en anglais ; textes visibles par l'utilisateur, commentaires métier et docs en français.
- Toute entrée externe (webhook, formulaire, sortie IA, réponse d'API) est validée par Zod avant usage.
- Tests à côté du code (`*.test.ts`) ou dans `tests/`. Base de test : `createTestDb()` (PGlite + migrations).
- Ne jamais logger un secret, un jeton, un email ou un téléphone complet (utiliser les fonctions de masquage de `lib/messaging`).
- Migrations : modifier `src/db/schema.ts` puis `pnpm db:generate --name <nom>`. Une migration appliquée n'est jamais réécrite.
- Rôles : propriétaire (tout, TOTP obligatoire) ; employé (leads assignés, appels, interventions). Vérifier le rôle côté serveur dans chaque action et route, pas seulement dans l'interface.

## Commandes

```
pnpm dev            # application (http://localhost:3000)
pnpm inngest:dev    # serveur Inngest local (npx inngest-cli@latest dev) — workflows
pnpm check          # lint + typage + tests (identique à l'intégration continue)
pnpm test           # tests Vitest (PGlite, aucun service externe requis)
pnpm db:generate    # génère une migration depuis schema.ts
pnpm db:migrate     # applique les migrations sur DATABASE_URL
pnpm db:seed        # réglages par défaut, zone, modèles de messages
```
