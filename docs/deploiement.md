# Déploiement : Vercel + Inngest Cloud + Supabase (UE)

Ce document décrit la mise en ligne des environnements **staging** et **production**, les régions à choisir, les variables par environnement, et la procédure de sauvegarde et de restauration de la base.

> Vérifié en novembre 2026 dans les documentations officielles : Vercel (« Configuring regions for Vercel Functions »), Supabase (« Connecting to Postgres », « API keys », « Backups », « TOTP MFA »), Sentry (« Data Storage Location »), Resend (« Regions »), Inngest (« Environment variables »). Les offres et les régions évoluent : revérifier avant chaque changement d'hébergement.

## 1. Vue d'ensemble

| Brique | Rôle | Région à choisir |
| --- | --- | --- |
| Vercel | Application Next.js (pages, routes, webhooks, `/api/inngest`) | Fonctions à **Paris (`cdg1`)** — par défaut Vercel exécute les fonctions à Washington (`iad1`) : à changer |
| Supabase | Postgres, authentification, stockage des photos | **UE** (Paris `eu-west-3` ou Francfort `eu-central-1`), même zone que Vercel |
| Inngest Cloud | Orchestration des workflows (relances, attentes, reprises) | Pas de région UE confirmée : n'y faire transiter que des identifiants (voir architecture.md) |
| Sentry | Erreurs | Organisation créée en **région UE** (Francfort) — non modifiable ensuite |
| Resend | Emails | Domaine d'envoi créé en **`eu-west-1` (Irlande)** — les données du compte restent aux États-Unis |
| Brevo | SMS | Société française (UE) |

## 2. Deux environnements séparés

| | Staging | Production |
| --- | --- | --- |
| Projet Supabase | `albatre-staging` (UE) | `albatre-production` (UE) |
| Vercel | Environnement *Preview* rattaché à la branche `staging` (domaine dédié, ex. `staging.exemple.fr`) | Environnement *Production*, branche `main` |
| Inngest | Environnement *Branch* ou environnement dédié « staging » | Environnement *Production* |
| Meta | Page et formulaires de **test**, leads créés avec l'outil de test des leads | Page réelle |
| Emails / SMS | Redirigés : `EMAIL_REDIRECT_TO` et `SMS_REDIRECT_TO` renseignés | Variables de redirection **vides** |
| Données | **Jamais de vraies données clients** | Données réelles |

Règles :

- **Jamais de copie de la production vers le staging.** Pour tester avec du volume, générer des données fictives.
- Le staging garde le **mode simulation global activé** sauf pendant un test d'envoi précis (vers la boîte et le numéro de test).
- Les clés (Supabase, Meta, Resend, Brevo, Telegram, Inngest, `TOKEN_SIGNING_SECRET`, `OPT_OUT_PEPPER`) sont **différentes** dans chaque environnement.
- Un bot Telegram distinct pour le staging évite de confondre les notifications.

## 3. Mise en place Vercel

1. Importer le dépôt dans Vercel (framework détecté : Next.js ; commande de build `pnpm build` ; pnpm est lu dans `packageManager`).
2. Fonctions à **Paris (`cdg1`)** : fixé par `vercel.json` (`"regions": ["cdg1"]`), qui prime sur le réglage *Settings* > *Functions* du tableau de bord.
3. *Settings* > *Environment Variables* : renseigner chaque variable de [`.env.example`](../.env.example) **séparément pour Production et pour Preview (staging)** :

| Variable | Staging | Production | Remarque |
| --- | --- | --- | --- |
| `APP_ENV` / `NEXT_PUBLIC_APP_ENV` | `staging` | `production` | |
| `APP_URL` | URL du staging | URL de production | Adresse du site public : liens des messages et notifications |
| `CRM_URL` | (vide) | Adresse séparée du CRM : `https://crm.albatre-nettoyage.fr` depuis le 8 décembre 2026 (avant : `https://albatre-crm.vercel.app`, gardée sur le projet, elle renvoie vers la nouvelle) | Facultatif. Le CRM y est servi seul (accueil = tableau de bord, jamais indexé) et la connexion quitte le site public. Ajouter d'abord l'adresse au projet Vercel (Settings > Domains). Voir `src/lib/auth/hosts.ts` |
| `DATABASE_URL` | pooler transaction du projet staging | pooler transaction du projet production | Port 6543 |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | projet staging | projet production | |
| `SUPABASE_PHOTOS_BUCKET` | `photos` | `photos` | Bucket privé dans chaque projet |
| `ANTHROPIC_API_KEY` | clé « staging » | clé « production » | Deux clés pour suivre les coûts séparément |
| `META_*` | app/page de test | app/page réelle | Voir meta-lead-ads.md |
| `RESEND_API_KEY`, `EMAIL_FROM` | | | Domaine authentifié (SPF, DKIM, DMARC) |
| `EMAIL_REDIRECT_TO` | boîte de test | **vide** | |
| `BREVO_API_KEY`, `SMS_SENDER` | | | |
| `SMS_REDIRECT_TO` | numéro de test | **vide** | |
| `TELEGRAM_BOT_TOKEN` | bot de staging | bot de production | |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | vide (Telegram) | jeton d'utilisateur système et identifiant du numéro d'envoi | Alerte de rappel, voir `docs/whatsapp.md` ; vides : Telegram seulement |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | env. Inngest staging | env. Inngest production | Pas de `INNGEST_DEV` |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | même projet Sentry | même projet Sentry | Distingués par `environment` |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | build | build | Envoi des source maps, jamais lus au runtime |
| `TOKEN_SIGNING_SECRET`, `OPT_OUT_PEPPER` | aléatoires | aléatoires, **définitifs** | Changer le poivre invalide la liste d'opposition |

4. `NEXT_PUBLIC_*` est figé **au moment du build** : après modification, relancer un déploiement.
5. Après le premier déploiement de chaque environnement : `pnpm db:migrate` et `pnpm db:seed` avec la `DATABASE_URL` de cet environnement (depuis un poste de confiance, ou une étape de déploiement dédiée), puis `pnpm user:create-owner`.
   Sur le poste du dirigeant, les accès au projet réel sont dans `.env.supabase.local` (jamais dans `.env.local`, que la démonstration recharge) : `set -a; . ./.env.supabase.local; set +a; pnpm db:migrate`. L'adresse directe de la base (`db.<ref>.supabase.co:5432`) n'est joignable qu'en IPv6 : depuis Vercel, utiliser le pooler en mode transaction (`aws-…-<région>.pooler.supabase.com:6543`, utilisateur `postgres.<ref>`).
6. Supabase Auth : désactiver les inscriptions libres (*Authentication > Sign In / Providers > Allow new users to sign up*). Les comptes sont créés par `pnpm user:create-owner` (rôle `employe` possible, `--invite` pour une invitation par email).
7. Site public : remplir **Réglages > Société** en entier avant d'ouvrir le site (téléphone, email, adresse, SIRET, et le bloc « Mentions légales du site » : forme juridique, immatriculation, directeur de la publication, hébergeur). Un champ vide s'affiche « [à compléter] » sur `/mentions-legales`, page obligatoire. Vérifier aussi la zone (Réglages > Zone : adresse réelle du dépôt) et le réglage `site` (secteurs et communes mises en avant).

## 4. Inngest Cloud

1. Créer l'application dans Inngest Cloud, puis l'intégration Vercel (ou synchroniser manuellement l'URL `https://<domaine>/api/inngest`).
2. Récupérer *Event Key* et *Signing Key* de chaque environnement Inngest et les placer dans les variables Vercel correspondantes.
3. Vérifier dans Inngest que les fonctions apparaissent après chaque déploiement (synchronisation).
4. Les événements ne transportent que des identifiants (UUID de lead, identifiant Meta du lead) : aucune coordonnée ne transite par Inngest.

## 5. Supabase en production

- Région UE, **mot de passe de base fort** (gestionnaire de mots de passe), accès au tableau de bord limité au dirigeant avec double facteur sur le compte Supabase lui-même.
- TOTP : activé par défaut ; ne pas le désactiver.
- Bucket `photos` **privé**.
- Plan gratuit : le projet est mis en pause après une période d'inactivité et **aucune sauvegarde automatique n'est fournie** (voir §6). Le plan Pro est recommandé dès les premiers clients réels.

## 6. Sauvegardes quotidiennes

Selon la documentation Supabase « Database Backups » : les projets **Pro, Team et Enterprise** sont sauvegardés automatiquement chaque jour (7 jours de rétention en Pro, 14 en Team) ; la restauration à un instant précis (PITR) est une option payante. Les projets **gratuits** ne sont pas sauvegardés : Supabase recommande d'exporter régulièrement les données avec `supabase db dump` et de garder des copies hors site.

**Attention : les sauvegardes de la base ne contiennent pas les fichiers du Storage (photos).** Ils se sauvegardent à part.

### Option A — plan Pro (recommandée en production)

- Sauvegardes quotidiennes automatiques (7 jours).
- En complément, un export logique hebdomadaire hors de Supabase (option B, à fréquence hebdomadaire) pour ne pas dépendre d'un seul fournisseur.

### Option B — export quotidien automatisé (obligatoire en plan gratuit)

Chaque nuit, depuis une machine de confiance ou une tâche planifiée :

```bash
# Connexion DIRECTE ou pooler en mode session (port 5432) : pas le pooler transaction.
supabase db dump --db-url "$BACKUP_DATABASE_URL" -f schema.sql
supabase db dump --db-url "$BACKUP_DATABASE_URL" --data-only -f data.sql
# Chiffrer AVANT de stocker hors de Supabase (clé gardée hors du stockage) :
tar czf - schema.sql data.sql | gpg --symmetric --cipher-algo AES256 -o "albatre-$(date +%F).tar.gz.gpg"
```

- Stockage : un espace situé dans l'UE, distinct du compte Supabase, avec rétention de 30 jours.
- Photos : copie quotidienne du bucket `photos` (API Storage compatible S3, ex. `rclone sync`), chiffrée de la même façon.
- Une tâche GitHub Actions planifiée peut exécuter ces commandes ; elle exigerait des secrets (`BACKUP_DATABASE_URL`, phrase de chiffrement) et produirait des fichiers de données clients : à mettre en place seulement après décision explicite du dirigeant sur le lieu de stockage. Elle n'est volontairement **pas** incluse dans le dépôt.
- Ne jamais déposer un export non chiffré sur un poste ou un service tiers.

### Option C — outil du dépôt : `pnpm db:backup` (sans `pg_dump` ni Supabase CLI)

Avec `DATABASE_URL` de la base à sauvegarder (ex. `set -a; . ./.env.supabase.local; set +a`) :

```bash
# Contrôle sans rien écrire : lecture complète, restauration en mémoire (PGlite), comparaison.
pnpm db:backup -- --verifier
# Sauvegarde chiffrée (AES-256-GCM) ; BACKUP_PASSPHRASE : 16 caractères au moins, gardée HORS du stockage.
BACKUP_PASSPHRASE='…' pnpm db:backup -- --sortie sauvegardes/albatre-$(date +%F).albsav
```

- Les 18 tables (17 avant la rémunération des assistantes du 8 décembre) sont lues dans une seule transaction en lecture seule (image cohérente), compressées puis chiffrées ; le fichier est relu, déchiffré et restauré en mémoire aussitôt écrit (une sauvegarde illisible est signalée tout de suite).
- Une sauvegarde n'en écrase jamais une autre ; `*.albsav` et `sauvegardes/` sont exclus du dépôt.
- N'affiche que des noms de tables et des nombres de lignes.
- Vérifié le 5 décembre 2026 sur la vraie base : 89 lignes, 16 tables identiques après restauration (1,1 s).
- Photos : non comprises (voir option B).

## 7. Test de restauration trimestriel

Une sauvegarde non testée n'est pas une sauvegarde. Chaque trimestre (janvier, avril, juillet, octobre) :

1. Créer un projet Supabase **temporaire** dans l'UE (ou une base Postgres locale), jamais le staging.
2. Restaurer la dernière sauvegarde :
   - option A : *Database* > *Backups* > restaurer dans le projet temporaire (ou télécharger l'export si disponible) ;
   - option B : déchiffrer l'export puis `psql "$RESTORE_URL" -f schema.sql && psql "$RESTORE_URL" -f data.sql` ;
   - option C : `BACKUP_PASSPHRASE='…' pnpm db:backup -- --restaurer-test <fichier>.albsav` — déchiffre, restaure dans une base en mémoire au schéma du dépôt et compare chaque table ; rien n'est écrit, aucun projet temporaire à créer.
3. Vérifier :
   - `pnpm db:migrate` avec `DATABASE_URL` pointant sur la base restaurée : aucune migration à appliquer (le schéma est à jour) ;
   - nombre de lignes de `leads`, `contacts`, `quotes`, `messages` cohérent avec la production à la date de la sauvegarde ;
   - date du lead le plus récent = veille de la sauvegarde ;
   - une photo restaurée s'ouvre.
4. Noter dans un journal (date, sauvegarde utilisée, durée de restauration, écarts constatés, personne).
5. **Supprimer** le projet temporaire et les fichiers déchiffrés.

Objectif : restauration complète en moins d'une heure, perte de données maximale d'une journée.

## 8. Vérifications après déploiement

- `/connexion` : connexion du propriétaire avec TOTP.
- `/confidentialite` : identité de la société correcte (réglage `societe`).
- Webhook Meta : vérification `hub.challenge` réussie, puis un lead de test apparaît (voir meta-lead-ads.md).
- Sentry : une erreur volontaire en staging apparaît dans l'environnement `staging`, sans email ni téléphone en clair.
- Dans le projet Sentry : *Settings* > *Security & Privacy* : activer le « Data Scrubber » et « Prevent Storing of IP Addresses » (seconde ligne de défense, en plus du masquage du code).
- Telegram : une notification de test ne contient que prénom, service, montant et lien.

## 9. Domaine albatre-nettoyage.fr (IONOS, 7 décembre 2026)

Domaine acheté chez IONOS, DNS gérés chez IONOS (la boîte `devis@albatre-nettoyage.fr` y est aussi). Déjà fait : domaine et `www` attachés au projet Vercel `alb-tre` ; domaine déclaré chez Resend (`eu-west-1`, id `125d5b77-416e-4722-9c92-4933c6069c4b`).

Enregistrements à saisir chez IONOS (Domaines & SSL > albatre-nettoyage.fr > DNS). **Ne pas toucher aux enregistrements MX et TXT du nom `@`** : ils font marcher la boîte IONOS.

| Type | Nom | Valeur | Pour |
| --- | --- | --- | --- |
| A | `@` | `76.76.21.21` (remplace l'adresse IONOS ; supprimer l'enregistrement AAAA de `@`) | site |
| CNAME | `www` | `cname.vercel-dns.com` (remplace les A et AAAA de `www`) | site |
| TXT | `resend._domainkey` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC2OYESfUcXF4ABZB+Kjs2G2syEF8qnWhlvksO+Q7IjJtvHU8Y5oORPaeRdzK3RozA3xklaHJYDRfPXDWuAokH3oUr80Xou9YyC3swxMQSWLhPwt0AaCqFxqHjW2Y8aB66xYkbEq/S15muRRPvfeVIsRObpfTg7btYOtBKDS4pMgQIDAQAB` | email (signature) |
| MX | `send` | `feedback-smtp.eu-west-1.amazonses.com`, priorité 10 | email (retours) |
| TXT | `send` | `v=spf1 include:amazonses.com ~all` | email (expéditeur autorisé) |
| CNAME | `rsend` | `send.forge.rmta.net` | email (demandé par Resend) |
| TXT | `_dmarc` | `v=DMARC1; p=none;` (seulement s'il n'existe pas déjà) | email (politique) |

**Fait le 7 décembre 2026** : enregistrements saisis par le dirigeant et publiés ; domaine vérifié chez Resend ; clé Resend `vercel-production-envoi` (envoi seulement, limitée à ce domaine) écrite directement dans Vercel (`RESEND_API_KEY`) ; `EMAIL_FROM` = `Albâtre <devis@albatre-nettoyage.fr>` ; `APP_URL` = `https://albatre-nettoyage.fr` ; `www` redirigé (308) vers le domaine nu ; production redéployée ; email d'essai livré à la boîte `devis@`. Vérifié : pas de `X-Robots-Tag` sur le domaine, lien canonique et `sitemap.xml` sur le domaine, pages du CRM renvoyées vers `albatre-crm.vercel.app`. **Ne jamais rediriger ni retirer `alb-tre-nniinn.vercel.app`** (webhooks Meta et Inngest) ni `albatre-crm.vercel.app`.

## 10. Prospection B2B par email : boîte IONOS (5b-2, 13 décembre 2026)

Les emails de prospection (écran Veille, bouton « Préparer un email ») partent de la boîte IONOS de la société par SMTP, **jamais par Resend** : la politique d'utilisation de Resend interdit tout email non sollicité, prospection des professionnels comprise (https://resend.com/legal/acceptable-use). Les réponses arrivent directement dans la boîte IONOS.

Variables à ajouter dans Vercel (projet `alb-tre`, Settings > Environment Variables, environnement Production), puis redéployer :

| Variable | Valeur |
| --- | --- |
| `SMTP_HOST` | `smtp.ionos.fr` |
| `SMTP_PORT` | `465` |
| `SMTP_USER` | `devis@albatre-nettoyage.fr` (adresse complète de la boîte) |
| `SMTP_PASSWORD` | mot de passe de cette boîte (secret : à saisir par le dirigeant, jamais dans le dépôt ni dans une conversation) |
| `PROSPECTION_EMAIL_FROM` | `Albâtre <devis@albatre-nettoyage.fr>` (même domaine que la boîte ; facultatif) |

Sources vérifiées le 13 décembre 2026 : aide IONOS France « Données de serveur pour IMAP, POP3 et SMTP » (`smtp.ionos.fr`, 465 en SSL/TLS, 587 en STARTTLS si le 465 est bloqué) et « Restrictions concernant l'envoi d'e-mails en masse » (50 emails par heure la première semaine de la boîte, 100 la deuxième, 400 jusqu'à 30 jours, 500 ensuite) ; Vercel ne bloque que le port 25.

DNS (lus le 13 décembre 2026, rien à changer) : SPF `v=spf1 include:_spf-eu.ionos.com ~all`, clés DKIM d'IONOS `s1-ionos._domainkey` et `s2-ionos._domainkey`, DMARC `p=none`, MX `mx00/mx01.ionos.fr`.

Garde-fous : brouillon toujours validé dans « À valider » (même si le modèle a été approuvé : refusé dans Réglages > Modèles), un premier email et deux relances au plus par prospect, plafond quotidien (Réglages > Veille B2B, 20 par défaut), jamais un marché public, contrôle de la liste d'opposition à la préparation et à l'envoi, information RGPD (art. 14) et désinscription en un clic dans chaque email. Sans ces variables, le bouton refuse de préparer (sauf simulation générale) et un email validé passe en échec sans repli sur Resend.

Essai avant le premier vrai prospect, sans toucher à la base : sur le Mac, créer `.env.smtp.local` (ignoré par git) avec les mêmes variables, puis `pnpm smtp:essai -- --to <votre adresse>` (ou une adresse donnée par mail-tester.com pour la note anti-spam). Le mot de passe n'est jamais affiché.

Relances (13 décembre 2026) : un email parti sans réponse est relancé au plus deux fois, une relance au bout de 4 jours puis un dernier email 7 jours plus tard (Réglages > Veille B2B, 0 pour couper). La fonction Inngest `prospection-quotidienne` (ex-`prospection-relances`, renommée le 13 décembre 2026) passe du lundi au vendredi à 7 h UTC, prépare les brouillons dans « À valider » (les plus anciens d'abord, dans le plafond du jour) et prévient par Telegram (nombre et lien seulement). Chaque relance reprend l'objet du premier email et ses Message-ID (`In-Reply-To`, `References`) : elle arrive dans la même conversation chez le destinataire. Arrêt dès que le prospect n'est plus « Qualifié », qu'un message entrant est enregistré, qu'il s'est opposé, ou qu'un email précédent a été refusé ou n'est pas parti. Les réponses arrivent dans la boîte IONOS ; quand IMAP est branché (paragraphe suivant), l'application les recopie sur la fiche et annule la relance en attente. Sans IMAP, vérifier dans la boîte avant de valider une relance (rappelé dans « À valider »). Dans les deux cas, faire avancer le prospect dans le pipeline quand il répond. Rien n'est préparé si l'agent 5 est arrêté. Aperçu : `pnpm smtp:essai -- --to <adresse> --apercu relance`.

Recherche automatique des emails (13 décembre 2026) : dans la même fonction, après les relances, l'agent 5 prend les prospects « Nouveau » les mieux notés et sans adresse (syndics, sociétés nouvelles, puis commerces du secteur), deux par brouillon encore possible, seize au plus par jour. Pour chacun : recherche web du site officiel (outil `web_search` d'Anthropic, modèle de tri, deux recherches au plus, nom, commune, activité et SIREN seulement), lecture par le code de l'accueil, des pages contact et mentions légales (robots.txt respecté, annuaires et réseaux sociaux refusés), vérification du SIREN ou du nom et du code postal, serveur de messagerie (MX) du domaine, puis brouillon à votre nom dans « À valider » avec la page où l'adresse a été lue. Une seule recherche par prospect, même sans résultat (événement `recherche_email` dans son historique). Coupé par la case de Réglages > Veille B2B, l'arrêt de l'agent 5 ou le plafond IA.

Commerces du secteur (13 décembre 2026) : s'il reste de la place, l'agent lit l'annuaire des entreprises autour du dépôt (`/near_point`, rayon `veille.commercesRayonKm`, 20 km par défaut, 50 au plus) pour les activités de Réglages > Veille B2B (codes NAF complets), dans leur ordre de priorité (d'abord celles qui ont presque toujours un site : agences immobilières, pharmacies, opticiens, comptables…), trois commerces au plus par activité et par jour, 60 pages au plus. Écartés : opposition à la prospection, non diffusible, cessée, entrepreneur individuel, activité exclue, établissement fermé, hors du rayon, commune exclue de la zone, SIREN déjà connu (client compris). Ces commerces (source `veille_sirene`, migration `0006`) n'apparaissent pas dans l'écran Veille : ils n'entrent dans le pipeline que si un email a été préparé. Coût estimé : 2 à 4 centimes par entreprise cherchée, soit 15 € par mois au plus avec 16 recherches par jour ouvré.

Lecture des réponses (13 décembre 2026) : la fonction Inngest `prospection-reponses` lit la boîte de réception IONOS en IMAP toutes les 20 minutes, de 5 h à 21 h UTC, en lecture seule (rien n'est marqué lu, déplacé ni supprimé ; les emails des 3 derniers jours, 200 au plus). Une réponse est rattachée à l'email de prospection par ses en-têtes (`In-Reply-To`, `References`), sinon par l'adresse de l'expéditeur (emails de prospection des 90 derniers jours). Ignorés : les emails de la boîte elle-même et ceux de l'adresse de copie (`veille.copieProspection`), pour qu'une réponse du dirigeant à sa copie ne passe pas pour celle du prospect. Effets, par le code et sans IA :

- réponse : copiée sur la fiche du prospect (message « Reçu », texte sans la citation, 4 000 caractères au plus), relance en attente annulée, plus aucune relance ensuite, événement `reponse_prospection` ;
- réponse automatique (absence, congés) : événement seulement, les relances continuent ;
- email non distribué (adresse refusée) : l'email de prospection passe en échec, ce qui arrête les relances, événement `email_prospection_non_distribue`.

Le statut du prospect ne change pas : c'est la personne qui le fait avancer. Variables : `IMAP_HOST` = `imap.ionos.fr` (port `IMAP_PORT`, 993 par défaut, SSL/TLS), avec l'identifiant et le mot de passe SMTP ci-dessus (même boîte). Sans `IMAP_HOST`, la fonction ne lit rien (`non_branche`). Source vérifiée le 13 décembre 2026 : aide IONOS France « Données de serveur pour IMAP, POP3 et SMTP » (`imap.ionos.fr`, 993, SSL/TLS, TLS 1.2 au moins).
