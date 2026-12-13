# Revue de sécurité — phase 1

Revue faite le 5 décembre 2026 (étape 7 d'`ETAT.md`), sur le code de la phase 1 : CRM, agent 1, formulaires publics, webhook Meta, Inngest, tableau de bord. À refaire avant chaque mise en ligne d'une nouvelle phase.

## Points vérifiés

| Point | Constat | Où le vérifier |
| --- | --- | --- |
| Secrets | Uniquement dans les variables d'environnement. `.env.local` est ignoré par git. La recherche des formats de clés (Anthropic, Resend, Brevo, Meta, Telegram, jetons JWT) ne trouve que des valeurs factices de tests. | `.gitignore`, `.env.example` |
| Lecture de l'environnement | Un seul lecteur validé par Zod. Seules exceptions, documentées : `NODE_ENV` (figé à la compilation) et les variables publiques `NEXT_PUBLIC_…`. | `src/lib/env.ts` |
| Journaux | Emails, téléphones, jetons et clés sont masqués avant tout `console.error`, tout enregistrement d'erreur et tout envoi à Sentry. | `sanitizeErrorMessage`, `maskRecipient`, `redactSecrets`, `src/lib/observability/scrub.ts` |
| Contrôle d'accès | Chaque action serveur du tableau de bord commence par une barrière d'accès (un test échoue sinon). Les routes d'export RGPD et d'aperçu du récapitulatif vérifient le droit. Un employé ne voit que ses demandes : pipeline, fiche, contacts, encart « Autres demandes ». | `tests/dashboard/actions-auth.test.ts`, `tests/dashboard/contacts.test.ts`, `pnpm smoke` |
| Base de données | RLS activée sur toutes les tables, sans politique : l'API REST de Supabase ne lit ni n'écrit rien. | test du schéma |
| Connexion de test | Inactive dans toute application construite par `next build` (`NODE_ENV` figé à la compilation), et seulement avec `APP_ENV=test` et un identifiant valide. | `src/lib/auth/e2e.ts` |
| Connexion | Double facteur obligatoire pour le propriétaire, limites de tentatives par compte et par adresse IP, cookies `httpOnly` et `SameSite=Lax`, déconnexion en POST seulement. | `src/lib/auth` |
| Redirections | La page de retour après connexion n'accepte que des chemins internes (`//`, schémas et caractères de contrôle refusés). | `sanitizeNextPath`, `src/lib/auth/paths.test.ts` |
| Webhook Meta | Signature HMAC-SHA256 calculée sur le corps brut et comparée à temps constant ; jeton de vérification comparé à temps constant. | `src/lib/meta/signature.ts` |
| Inngest | En production, le SDK vérifie la signature de chaque appel avec `INNGEST_SIGNING_KEY` ; `INNGEST_DEV` n'est jamais défini hors du poste local. | `docs/deploiement.md` |
| Formulaires publics | Jeton signé (24 h, 3 secondes minimum), pot de miel, idempotence, photos contrôlées sur leurs octets réels (4 Mo au total), **limite de 5 nouvelles demandes par adresse IP et par heure** (ajoutée pendant la revue). | `src/lib/forms` |
| Alerte de rappel (WhatsApp, Telegram) | Prénom, prestation, commune et lien seulement (jamais téléphone, email ni adresse) ; API officielle de Meta, jeton d'utilisateur système en variable d'environnement, jamais dans les erreurs (test dédié) ; une seule alerte par demande. | `src/lib/notify/callback.ts`, `src/lib/notify/whatsapp.ts` |
| Origine des demandes du site | Chemins de pages, paramètres `utm_*`, régie d'un clic publicitaire (jamais l'identifiant), domaine d'origine : revalidés et minimisés par le serveur (`parseLeadOrigin`, tests dédiés). Aucun cookie ni stockage sur l'appareil. | `src/lib/crm/origin.ts`, `src/components/site/origin-fields.tsx` |
| Injection de HTML | Un seul `dangerouslySetInnerHTML` : les données structurées du site (JSON-LD), sérialisées par `serializeJsonLd` qui échappe `<`, `>`, `&` et les séparateurs de ligne (test dédié). L'aperçu du récapitulatif est servi avec une politique de sécurité qui interdit tout script. | `src/lib/site/identity.ts`, `src/app/(dashboard)/reglages/recapitulatif/route.ts` |
| En-têtes HTTP | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` ; en-tête `X-Powered-By` retiré. | `next.config.ts` |
| IA | Le texte du client est encadré comme une donnée, jamais comme une instruction. La sortie est validée par un schéma sans prix ni action. Chaque appel est journalisé (entrée, sortie, modèle, coût) et un plafond mensuel s'applique. | `src/lib/ai`, `src/agents/collecte` |
| Messages sortants | Passent par la file « À valider », sauf les modèles pré-approuvés. Aucun ne porte la mention « Assistant automatique » (retirée le 13 décembre 2026, voir `lib/messaging/disclosure.ts`). Une opposition bloque tout envoi. Le mode simulation est activé par défaut. | `src/lib/messaging` |

## Corrigé pendant la revue

- **Formulaire `/demande` sans limite par visiteur.** Un robot pouvait créer des demandes en masse. Chacune déclenche un appel IA, ce qui peut épuiser le plafond mensuel et bloquer le traitement des vraies demandes. Une fois l'accusé de réception pré-approuvé, chacune déclencherait aussi un SMS vers un numéro inconnu. Le formulaire accepte désormais **5 nouvelles demandes par adresse IP et par heure** (`src/lib/forms/throttle.ts`). Corriger un champ ou renvoyer deux fois le même formulaire ne compte pas.

## Avant la mise en ligne

1. **Robots venant de nombreuses adresses (moyen).** La limite par adresse IP est gardée en mémoire par chaque instance du serveur : elle freine un robot isolé, pas un réseau de robots. Avant de pré-approuver l'accusé de réception par SMS : activer la protection anti-robot de l'hébergeur (Vercel Firewall ou BotID) ou un test anti-robot respectueux de la vie privée (Cloudflare Turnstile). Envisager aussi un plafond quotidien des SMS automatiques.
2. **Dépendances (faible).** `pnpm audit --prod` signale 10 alertes (1 critique, 3 élevées, 6 moyennes). Toutes se trouvent dans des dépendances indirectes d'outils : Inngest → OpenTelemetry → gaxios → rimraf (glob, minimatch, cross-spawn), et le plugin de build de Sentry (glob, minimatch). L'alerte critique (cross-spawn) ne concerne que Windows. Aucune n'est atteignable par la requête d'un visiteur. Mettre à jour `inngest` et `@sentry/nextjs` dès que des versions corrigées sortent, puis relancer `pnpm audit --prod`.
3. **Politique de sécurité du contenu globale (faible).** Absente, sauf sur l'aperçu du récapitulatif. Avec Next.js, elle demande un nonce par requête pour les scripts. À ajouter avec le pixel Meta (phase 4), qui obligera de toute façon à lister les domaines autorisés.
4. **HSTS.** Vercel le pose automatiquement sur ses domaines. À vérifier sur le domaine de la société après la mise en ligne.
5. **Clé Anthropic de développement.** Elle a circulé hors du gestionnaire de secrets pendant le développement : en créer une nouvelle pour le staging et la production, et révoquer l'ancienne.
6. **Variables d'environnement.** En staging et en production, ne jamais définir `INNGEST_DEV` ni `E2E_AUTH_USER_ID`. En production, laisser vides `EMAIL_REDIRECT_TO` et `SMS_REDIRECT_TO` (voir `docs/deploiement.md`).
