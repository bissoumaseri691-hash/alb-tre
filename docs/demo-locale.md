# Démonstration locale

Pour voir et utiliser l'application sur votre ordinateur, **sans aucun compte externe** (ni Supabase, ni Inngest, ni Vercel, ni fournisseur d'emails ou de SMS).

## Lancer

```
pnpm demo
```

Puis ouvrir l'adresse affichée (par défaut http://127.0.0.1:3000). La première page met quelques secondes à se compiler.

| Option | Effet |
| --- | --- |
| `--port 3217` | Autre port (si 3000 est déjà pris). |
| `--reset` | Efface la base de démonstration et repart de zéro. |
| `--as employe` | Connecté comme l'employé (il ne voit que les demandes qui lui sont assignées). |

Arrêter : `Ctrl+C`. Les données sont conservées dans `.demo/data` (dossier ignoré par git) jusqu'au prochain `--reset`.

## Ce qu'il y a dedans

- 17 demandes **fictives** (noms inventés, emails en `@example.fr`, numéros dans les tranches réservées à la fiction 01 99 00 xx xx et 06 39 98 xx xx), passées par le vrai circuit de l'agent 1 avec un faux modèle d'IA : qualifiées, à compléter, rejetées (hors zone, spam), confiées à une personne, puis quelques gestes de l'équipe (appel, visite, devis, signature, perte).
- Deux messages en attente dans « À valider », une erreur de traitement (ligne rouge), quatre demandes assignées à l'employé, une cliente (Sarah) revenue pour une seconde demande.
- Deux comptes : la propriétaire (`proprietaire@example.fr`) et l'employé (`employe@example.fr`).

## Ce qui est simulé

- **Aucun message ne part** : le mode simulation global est activé et aucun fournisseur d'envoi n'est configuré. Valider un message dans « À valider » le passe en « simulé ».
- Les notifications Telegram sont ignorées (pas de jeton).
- Les modèles de messages ne sont pas pré-approuvés, comme à la livraison : tout nouveau message passe par « À valider ».

## Traitement automatique des nouvelles demandes (facultatif)

Une demande envoyée par le formulaire `/demande` est enregistrée, mais l'agent 1 ne la traite que si le serveur Inngest local tourne :

```
pnpm inngest:dev    # dans un autre terminal ; adresse : http://127.0.0.1:<port>/api/inngest
```

L'extraction utilise alors la clé `ANTHROPIC_API_KEY` de `.env.local` : c'est le **vrai modèle**, avec un coût réel (quelques centimes par demande). Sans clé, la demande échoue proprement à l'étape d'extraction et apparaît en rouge dans l'écran Agents.

## Sécurité de la connexion de test

La démonstration utilise la connexion de test (`APP_ENV=test` + `E2E_AUTH_USER_ID`, voir `src/lib/auth/e2e.ts`) :

- elle n'est **jamais active dans une application construite** (`next build`) : le contrôle lit `NODE_ENV` à la compilation, le code devient mort en production ;
- `next dev` est lié à **127.0.0.1** uniquement : personne sur le réseau ne peut s'y connecter ;
- les comptes réels (Resend, Brevo, Telegram, Meta, Supabase, Sentry, Inngest Cloud) sont retirés de l'environnement de la démonstration ; les secrets de signature sont propres à la démo (`.demo/secrets.json`).

## Base de démonstration

PGlite (Postgres compilé en WebAssembly) dans le processus de `pnpm demo`, servie sur 127.0.0.1 par `@electric-sql/pglite-socket`. PGlite n'a qu'une session partagée par toutes les connexions ; `scripts/lib/pglite-server.ts` remplace la file de requêtes de la bibliothèque pour que les connexions de Next ne se gênent pas, et `DATABASE_FETCH_TYPES=0` évite que le pilote `postgres` ouvre une transaction concurrente pour charger les types. Ces deux réglages ne concernent que la démonstration.

## Test de fumée

```
pnpm smoke
```

Démarre l'application sur une base neuve, appelle chaque page et chaque route (pages publiques, tableau de bord, webhook Meta signé et non signé, `/api/inngest`), enregistre une demande et un complément par la logique des formulaires, puis recommence connecté comme l'employé (refus attendus sur « À valider », Agents, Réglages, Indicateurs et sur une demande qui ne lui est pas assignée). Échoue à la moindre erreur dans les journaux du serveur. Arrêter `pnpm demo` avant (un seul `next dev` à la fois par projet).
