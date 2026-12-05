# État d'avancement du projet

Dernière mise à jour : 5 décembre 2026, 00 h 50. **Plus rien ne tourne.** Étape 1 (cœur de l'agent 1) terminée ; prochaine étape : 2 (formulaires publics).
Ce fichier dit où en est la construction et comment la reprendre. Le cahier des charges reste `SPEC.md`, les règles de code restent `CLAUDE.md`.

## En bref

- Phase 0 (fondations) : faite pour tout ce qui se vérifie sans compte externe.
- Phase 1 (CRM et agent 1) : bibliothèques terminées et testées ; **cœur de l'agent 1 terminé et testé** (20 cas d'acceptation à 100 % avec un faux modèle) ; formulaires, câblage Inngest et tableau de bord **non terminés**.
- Phases 2 à 6 : pas commencées.
- Rien n'est déployé et rien n'est commité dans git (dépôt initialisé, aucun commit).

## État vérifié le 5 décembre à 00 h 50

- `pnpm check` (lint + typage + tests) : **vert**, 67 fichiers, 1 360 tests.
- `pnpm eval:collecte` sur le **vrai modèle** (claude-haiku-5-5, 5 décembre, 01 h 05) : **21/21 classés (100 %)**, précision des champs 126/126, aucune sortie invalide, coût 0,0146 €. Critère d'acceptation « 20 cas à 100 % » atteint. La clé est dans `.env.local` (ignoré par git).
- `pnpm build` : non relancé (rien n'a changé côté pages ; à relancer à l'étape 2).

## Avancement détaillé

| Étape | Contenu | État |
| --- | --- | --- |
| Socle | Next.js 16, schéma des 16 tables avec RLS, migration initiale, réglages en base, événements Inngest typés, base de test en mémoire | Terminé |
| Vague 1 | IA structurée (journal, coût, plafond), interrupteurs d'agents, géocodage et zone, CRM, messagerie avec file de validation, Telegram, authentification avec double facteur, webhook Meta signé, photos, Sentry, intégration continue, PWA, documentation | Terminé |
| Préparation vague 2 | Lieu d'intervention par demande, cookies d'authentification `httpOnly`, connexion de test hors production | Terminé |
| File de validation | `src/lib/approvals/` : décider, lister, compter, envoyer ou bloquer après décision | Écrit avec ses tests, à relire |
| Cœur de l'agent 1 | `src/agents/collecte/` : ingestion Meta, extraction, décision, application, relance, réévaluation après complément, filet de sécurité, échecs ; `index.ts` et `README.md` (API et câblage Inngest attendu) ; tests dans `tests/collecte/` (20 cas, injection, idempotence, garde-fous) ; `scripts/eval-collecte.ts` | Terminé |
| Formulaires publics | `src/lib/forms/` commencé (`fields.ts`, `shared.ts`) ; pages `/demande` et `/completer/[jeton]` | **Partiel** : pages non créées |
| Socle du tableau de bord | `src/lib/dashboard/context.ts` et `format.ts` avec tests, `src/app/globals.css`, `src/components/ui/icons.tsx`, `src/components/dashboard/brand.ts` | **Partiel** : composants d'interface et `layout.tsx` non créés |
| Câblage Inngest | `src/agents/collecte/functions.ts`, `src/inngest/functions.ts`, `src/inngest/deps.ts`, `src/app/api/inngest/` | Pas commencé |
| Pages du tableau de bord | Pipeline, fiche lead, À valider, Agents, Réglages, Indicateurs, export et suppression RGPD | Pas commencé |
| Démonstration locale | `scripts/demo.ts`, `scripts/demo-data.ts`, `scripts/smoke.ts`, `docs/demo-locale.md` | Pas commencé |
| Revue et page de synthèse | Revue de sécurité et de conformité, captures d'écran, lien remis au dirigeant | À faire |

## Reste à faire, dans l'ordre conseillé

Un module à la fois, chacun terminé par `pnpm check` vert avant de passer au suivant.

1. ~~**Cœur de l'agent 1**~~ : fait le 5 décembre (voir `src/agents/collecte/README.md`).
2. **Formulaires publics** : finir `src/lib/forms/`, créer `/demande`, `/demande/merci` et `/completer/[jeton]`.
3. **Câblage Inngest** : fonctions, dépendances réelles, route `/api/inngest`.
4. **Tableau de bord, version courte** : composants et `layout.tsx`, puis pipeline et fiche lead, puis À valider.
5. **Démonstration locale** : `pnpm demo` avec données fictives, pour voir l'application sans compte externe.
6. **Tableau de bord, suite** : Agents, Réglages, Indicateurs, export et suppression RGPD.
7. **Vérification finale** : `pnpm check`, `pnpm build`, test de fumée, revue de sécurité, page de synthèse avec captures d'écran.

Les étapes 1 à 5 suffisent pour un premier aperçu utilisable. Les consignes détaillées de chaque module sont dans `docs/suivi/consignes-vague-2.txt` (elles sont écrites pour des agents parallèles, mais le contenu attendu reste valable).

## Reprendre en mode économe

La construction multi-agents en effort maximal a épuisé une première fois la limite hebdomadaire, puis en consommait de nouveau beaucoup. Pour la suite :

- désactiver le mode ultracode, qui pousse à lancer plusieurs agents pour chaque tâche ;
- choisir un effort moyen ou élevé plutôt que maximal ;
- travailler un module à la fois dans une conversation neuve, sans sous-agents, et s'arrêter après chaque module.

Message à donner à Claude Code dans une nouvelle conversation :

> Lis ETAT.md, SPEC.md et CLAUDE.md. Travaille seul, sans sous-agents ni workflow. Lance `pnpm check`, puis fais uniquement l'étape 2 de la section « Reste à faire » d'ETAT.md, en reprenant les fichiers déjà écrits et les consignes de `docs/suivi/consignes-vague-2.txt`. Arrête-toi quand `pnpm check` est vert, mets ETAT.md à jour et dis-moi ce qui est fait.

Puis une étape par message, dans l'ordre.

## Décisions prises

- Drizzle plutôt que Prisma, Inngest plutôt que Trigger.dev, Resend pour l'email, Brevo pour les SMS.
- Tests sur Postgres en mémoire (PGlite) : ni Docker ni Supabase local nécessaires.
- RLS activée sur toutes les tables, sans politique : l'API REST de Supabase ne lit rien, tout passe par le serveur et l'autorisation est faite dans le code.
- Cache Components de Next 16 désactivé : toutes les données dépendent de l'utilisateur connecté.
- Mode simulation global activé par défaut ; les modèles de messages livrés ne sont pas pré-approuvés, c'est au propriétaire de les approuver dans Réglages.
- Les notifications Telegram internes partent aussi en simulation, préfixées `[SIMULATION]`.
- Le lieu d'intervention est stocké par demande : un syndic ou un marchand de biens a plusieurs sites.
- Connexion de test (`APP_ENV=test` et `E2E_AUTH_USER_ID`) pour la démonstration locale et les tests de bout en bout ; elle est inactive dans toute application construite par `next build`.
- Une seule migration initiale, régénérée tant qu'aucune base n'est déployée.
- Agent 1 : une demande qui n'est pas une demande de devis (question, réclamation) reste « nouveau » et une personne est prévenue, sans réponse automatique. Après le complément, la fiche est réévaluée sans nouvel appel IA ; encore incomplète, elle reste « à compléter » sans second message (l'équipe est prévenue pour appeler).
- Ajouts aux bibliothèques pendant l'étape 1 : deux types de notification Telegram (`intervention_humaine`, `lead_non_traite`) et les libellés d'historique des événements de l'agent 1 (`lib/crm/events.ts`).

## Incidents et précautions

- **10 novembre** : première tentative de vague 2 arrêtée par la limite d'usage hebdomadaire, après une mise en veille du Mac en pleine exécution.
- **5 décembre** : seconde tentative arrêtée volontairement au bout de 30 minutes, pour préserver le quota. Les fichiers partiels sont restés sur le disque.
- **5 décembre (suite)** : reprise en mode économe (une conversation, sans sous-agents) ; étape 1 terminée en une session.
- **Veille** : pendant une longue exécution, garder le Mac branché et l'écran ouvert (`caffeinate -i -s`) ; capot fermé, il s'endort quand même.
- **Next 16** : un seul `next dev` à la fois par projet.

## Ce que le dirigeant doit fournir

Reprise de la liste « À fournir » de `SPEC.md`. Rien de tout cela n'a encore été fourni.

- Pour mettre la phase 1 en ligne : projet Supabase en région UE, compte Vercel, compte Inngest, clé API Anthropic, compte Resend avec domaine authentifié, compte Brevo pour les SMS, bot Telegram, Meta Business vérifié avec Page et application développeur.
- Pour remplacer les valeurs provisoires : nom de la société, SIRET, adresse du dépôt, zone desservie, textes des messages (complément, refus hors zone, accusé de réception).
- Pour la phase 2 : grille tarifaire complète, 30 devis chiffrés à la main, régime de TVA, conditions de paiement, durée de validité des devis, attestation RC pro.
- À faire relire par un professionnel : politique de confidentialité (`/confidentialite`) et registre des traitements (`docs/registre-traitements.md`), aujourd'hui à l'état de brouillon.

## Vérifications que seul le dirigeant peut faire

- Lead de test Meta visible en moins d'une minute (outil de test des leads de Meta) : demande les comptes Meta et un déploiement.
- ~~Classement des 20 cas par le vrai modèle~~ : fait le 5 décembre, 21/21. À relancer (`pnpm eval:collecte`) après toute modification du prompt ou changement de modèle. Variante avec le vrai géocodage : `pnpm eval:collecte --geocodage-reel`.
- Connexion du propriétaire en double facteur sur un vrai projet Supabase.
- Déploiement staging en ligne.

## Commandes

```
pnpm check            # lint + typage + tests
pnpm build            # build de production
pnpm eval:collecte    # évaluation de l'agent 1 sur le vrai modèle (--faux-modele : hors ligne)
pnpm demo             # application locale avec données fictives (à écrire, étape 5)
pnpm db:migrate       # migrations sur DATABASE_URL
pnpm db:seed          # réglages, zone et modèles par défaut
pnpm user:create-owner -- --email … --name "…"
```

Documentation : `README.md` (installation), `docs/architecture.md`, `docs/conformite.md`, `docs/deploiement.md`, `docs/meta-lead-ads.md`.
