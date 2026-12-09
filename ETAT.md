# État du projet

Dernière mise à jour : 9 décembre 2026, 18 h 30.

Ce fichier dit où en est le projet et comment le reprendre. Il doit rester **court** (moins de 150 lignes) : une conversation neuve le lit en entier. Le cahier des charges est `SPEC.md`, les règles de code `CLAUDE.md`. Tout le détail d'avant (décisions, essais, identifiants, incidents) est dans `docs/historique.md` : ne pas le lire en entier, chercher la section utile (`grep -n "^## " docs/historique.md`).

## Reprendre (nouvelle conversation)

**Où on en est (9 décembre, 18 h 30)** : la campagne Meta est prête et EN PAUSE (détail et marche à suivre : `docs/meta-publicite.md`, dernière section). Les deux pubs portent depuis le 9 décembre, 18 h, les vidéos avec musique de fond. La demande d'essai sur le formulaire v4 est passée le 9 décembre (CRM en 4 s, alerte WhatsApp, pré-devis). Suite : le dirigeant active lui-même (plafond de dépenses du compte à régler avant).

1. Lire ce fichier et `CLAUDE.md`. `SPEC.md` seulement pour la partie concernée.
2. `git status` doit être propre et à jour avec `origin/main` (incident du 5 décembre : copie de travail revenue en arrière ; comparer au dernier commit avant de continuer).
3. Travailler seul, sans sous-agents ni workflow, un module à la fois ; `pnpm check` vert avant et après.
4. **Demander au dirigeant avant de commiter et d'envoyer** : un envoi sur `main` redéploie la production.
5. Fin d'étape : mettre à jour « État actuel », « En attente du dirigeant » ou « Reste à coder », et ajouter une ligne au « Journal ». Au-delà de 15 lignes de journal, déplacer les plus anciennes à la fin de `docs/historique.md`.

## État actuel

- **En ligne** : site public **https://albatre-nettoyage.fr** (domaine IONOS, DNS chez IONOS ; `APP_URL` depuis le 7 décembre ; `www` y renvoie ; l'ancienne adresse https://alb-tre-nniinn.vercel.app marche toujours, sans redirection), CRM https://crm.albatre-nettoyage.fr (depuis le 8 décembre ; l'ancienne https://albatre-crm.vercel.app y renvoie ; même application Vercel, projet `nniinn/alb-tre`, dépôt GitHub `bissoumaseri691-hash/alb-tre`). Base Supabase (UE), migrations appliquées jusqu'à `0004_agenda`.
- **Code** : toutes les phases de la SPEC sont codées et testées (collecte, devis, relances, interventions, avis, publicité Meta, veille B2B, RGPD, sauvegardes), plus l'agenda de l'équipe, le contrat d'entretien PDF et le site vitrine (thème vitres).
- **Mode de démarrage** : le dirigeant rappelle lui-même chaque demande. **Email branché le 7 décembre** (Resend, domaine vérifié, `RESEND_API_KEY` limitée à l'envoi et `EMAIL_FROM` = `devis@albatre-nettoyage.fr` dans Vercel) : un envoi décidé à la main dans le CRM part désormais pour de vrai ; les agents restent en simulation. Pas de SMS (`BREVO_API_KEY` absente). Le site annonce un rappel, pas un message automatique.
- **Simulation** : générale coupée ; gardée par agent pour `collecte`, `devis`, `relances`, `veille` ; coupée pour `pub` (renvoi des étapes à Meta seulement ; `publicite.ecritureMeta` = false, aucune écriture chez Meta).
- **Alertes internes** : WhatsApp (API officielle, numéro de test Meta), modèles approuvés `nouvelle_demande_recue` et `demande_en_attente_rappel`. Telegram non utilisé (compte du dirigeant limité).
- **Prix** : grille des vitres enregistrée, franchise de TVA, formules −5 / −10 / −15 % **dès le 2e passage** (1er passage sans remise), offre de bienvenue −20 % (maison) active depuis le 7 décembre, minimum 90 € (particuliers), 50 € en régulier et 80 € en passage unique (commerces), vitres à l'étage +20 %, fin de chantier +40 %, page `/tarifs` activée. Crédit d'impôt désactivé (pas de déclaration SAP).
- **Meta** : formulaires → CRM vérifiés de bout en bout ; formulaire v4 (vrais prix dans l'intro, bouton « Voir le site ») ; renvoi des étapes (API Conversions) en marche ; pixel du site après consentement. **Campagne créée EN PAUSE le 9 décembre** (rien n'est dépensé) : 1 ensemble (18 km autour du centre de zone, 25 ans et plus, audience Advantage+), budget de 15 € par jour au niveau de la campagne (demande du dirigeant), 2 pubs vidéo « Corvée » et « Résultat », avec voix et musique de fond depuis le 9 décembre, 18 h (titres, descriptions et textes réécrits ; aucun canal de discussion coché, ni WhatsApp ni Messenger). L'activation est le clic du dirigeant.
- **Référencement** : le site est indexable sur `albatre-nettoyage.fr` (plus de `noindex`, lien canonique et `sitemap.xml` sur le domaine). Reste la Search Console (compte Google du dirigeant).
- **Clients** : aucun vrai client en base au 7 décembre (essais du dirigeant et prospects de test).

## En attente du dirigeant

- **Assistantes à distance (ni leurs numéros ni leurs emails ne sont écrits dans le dépôt), 8 décembre** : deux comptes « employé » créés (mots de passe choisis par le dirigeant, à faire changer à la première connexion sur `/mot-de-passe/nouveau`), numéros sur les comptes et dans les destinataires du numéro de test WhatsApp (essais acceptés par Meta). Les nouvelles demandes leur sont assignées chacune son tour (Réglages > Notifications). Rémunération au pourcentage active : 10 %, 15 % à partir de 200 € HT (choix du dirigeant du 8 décembre), première prestation seulement (Réglages > Utilisateurs). Reste au dirigeant : leur transmettre l'adresse du CRM et leurs identifiants, confirmer qu'elles reçoivent l'alerte, les ajouter au registre des traitements, noter les sommes payées dans « Rémunérations ». À savoir : une assistante peut terminer elle-même une intervention de ses demandes ; le dirigeant contrôle dans « Rémunérations » avant de payer.
- **Adresse du CRM : `https://crm.albatre-nettoyage.fr` depuis le 8 décembre** (`CRM_URL` dans Vercel ; l'ancienne `albatre-crm.vercel.app` renvoie vers la nouvelle, chemin conservé, à ne jamais retirer : le bouton des modèles WhatsApp pointe dessus). Reste au dirigeant : ajouter `https://crm.albatre-nettoyage.fr/**` dans Supabase Auth > URL Configuration > Redirect URLs (lien « mot de passe oublié »).
- **Mode appel (en ligne depuis le 8 décembre)** : relire les phrases du script (`src/content/call-script.ts`), créer un compte « employé » par assistante (`pnpm user:create-owner -- --email … --name "Prénom Nom" --role employe` ; le prénom du compte est dit dans le script) et leur assigner les demandes (carte « Assignation » de la fiche).
- **Après le branchement du domaine (7 décembre)** : (1) Search Console : ajouter la propriété `albatre-nettoyage.fr` et envoyer `https://albatre-nettoyage.fr/sitemap.xml` ; (2) mettre la nouvelle adresse du site sur la fiche Google, la Page Facebook et dans les publicités ; (3) décider quand couper la simulation des agents `collecte` et `devis` (messages automatiques aux clients).
- **Message WhatsApp automatique au client : en attente (décision du 7 décembre)**. Le 07 50 88 45 91 est le WhatsApp du dirigeant (il reçoit les alertes) : Meta refuse un numéro à la fois dans l'application et dans l'API. Choix du dirigeant : **un 2e numéro dédié** à l'envoi (à fournir). Rien n'est codé : canal `whatsapp` de `lib/messaging`, consentement, modèle Meta, et réception des réponses des clients (webhook) à prévoir.
- **Changer les codes collés dans la conversation** : clé secrète de l'app Meta, jetons de `albatre-crm`, clé Resend « Full access » (à supprimer dans Resend : la production utilise sa propre clé `vercel-production-envoi`), clé SMTP Brevo. Marche à suivre : `docs/historique.md`, « Reprendre ici », point 4.
- **Crédit d'impôt** : déclaration « services à la personne » (NOVA), puis Réglages > Devis. La section du site et la mention des devis apparaissent alors seules. Règle des 30 % d'activité hors particuliers à confirmer auprès de la DDETS.
- **Adresse du siège (domicile)** : les mentions légales n'affichent que « 77000 Melun », ce qui n'est pas complet au regard de la loi (LCEN), et les devis portent encore l'adresse du domicile. À régulariser par une **adresse de domiciliation** (à déclarer au guichet unique, puis Réglages > Société : « Adresse du siège », et vider « Adresse affichée sur le site »). Demander aussi à l'INSEE la diffusion partielle de sa fiche (annuaires publics).
- **Contrat d'entretien** : adhérer à un médiateur de la consommation (Réglages > Grille > Contrat d'entretien) ; faire relire le contrat par un juriste.
- **Avant les premières interventions** : assurance RC Pro ; vérifier le code APE (lavage de vitres, 81.22Z).
- **Publicité (campagne en pause, à activer par le dirigeant)** : (1) musique de fond : fait le 9 décembre (vidéos `albatre_pub_CORVEE_finale.mp4` et `albatre_pub_RESULTAT_finale.mp4`) ; (2) demande d'essai sur le formulaire v4 : faite le 9 décembre, arrivée dans le CRM (« Test Meta Albatre v4 », à supprimer par le bouton RGPD de sa fiche) ; (3) supprimer son ancien brouillon (numéro WhatsApp de test) ; (4) activer campagne, ensemble et les 2 pubs ; (5) régler un plafond de dépenses du compte ; (6) relier son compte Instagram professionnel dans Business Suite (les pubs passent déjà sur Instagram sous le nom de la Page) ; (7) relire la garantie « Zéro trace » (Réglages > Grille > Contrat d'entretien) : elle s'appliquait déjà par la valeur par défaut et le site l'affiche ; enregistrée en base le 9 décembre, elle engage à repasser gratuitement sous 48 heures ouvrées après un signalement fait dans les 48 heures : délai à ajuster si besoin ; (8) « Payé par » : « Albâtre » (à lui de voir s'il met sa raison sociale) ; (9) garder l'accord écrit de l'auteur des images des vidéos ; (10) archiver les formulaires v1 et v2. À savoir : les vidéos affichent « Maison 108 € » sans dire plain-pied ; le texte des pubs donne aussi le prix avec un étage (130 €).
- **À faire relire par un professionnel** : politique de confidentialité, registre des traitements (`docs/registre-traitements.md`).
- **Divers** : liens de la fiche Google dans Réglages > Société ; supprimer les trois prospects de test « Test Meta Albatre » (v1, v2, v4 ; bouton RGPD de chaque fiche) ; **tenir les promesses du site** (devis sous 24 h, week-end, réponses WhatsApp sur son numéro : Réglages > Site pour les retirer) ; vidéo publicitaire « pour les 10 premiers foyers » à accorder avec l'offre réelle ; garder la preuve écrite de l'autorisation des vidéos de l'accueil ; vérifier que les inscriptions Supabase sont fermées.

## Reste à coder

- **5b-2** : brouillon d'email B2B par prospect (file « À valider », désinscription, contrôle d'opposition). **5b-3** : permis de construire (Sitadel). **5b-4** : tableau mensuel source → signés. Détail : `docs/historique.md`, « Phase 5 ».
- **4d** : essai de l'écriture chez Meta sur un compte publicitaire de test.
- **Phase 6** : jeu de 50 vraies demandes pour l'évaluation (quand il y aura des clients).
- **Plus tard** : réponses aux avis Google (API Google Business Profile, accès à demander à Google).
- **Améliorations notées par l'analyse du 7 décembre** (aucune urgente) :
  - index sur `approvals.lead_id`, `agent_runs.lead_id`, `messages.contact_id` (utiles à la purge RGPD quand le volume montera ; migration `0005` à appliquer à la vraie base) ;
  - en-tête `Content-Security-Policy` (à régler avec le pixel Meta, Sentry et Supabase, d'abord en mode « report-only ») ;
  - 4 alertes « modérées » restantes de `pnpm audit` (outils de build de Sentry et Inngest, sans effet à l'exécution) : attendre leurs mises à jour ;
  - gros fichiers à découper le jour où on y retouche : `reglages/page.tsx` (895 lignes), `window-quote-form.tsx` (766), `messaging/send.ts` (700).

## Précautions

- Ordinateur du dirigeant (8 Go) : lancer VS Code depuis le dossier Applications (l'icône du Dock a été corrigée le 9 décembre : elle pointait sur l'image disque de Téléchargements), une seule conversation Claude ouverte à la fois, et repartir d'une conversation neuve quand elle devient longue.

- Ne jamais envoyer de formulaire sur l'application branchée à la vraie base : les essais se font sur la démo (`pnpm demo --port 3400`, données fictives dans `.demo/`).
- Un seul `next dev` à la fois dans ce dossier (`pnpm demo`, `pnpm smoke` et `pnpm dev` s'excluent). Ne pas toucher au port 3100 (autre projet du dirigeant).
- Secrets : le dirigeant les écrit lui-même dans les fichiers `.env.*.local` (ignorés par git) ; ne jamais les afficher ni les recopier.
- `alb-tre-nniinn.vercel.app` ne doit jamais être redirigée ni retirée du projet : les webhooks Meta et Inngest pointent dessus.
- Un formulaire Meta ne se modifie pas : en créer un nouveau et archiver l'ancien. Un modèle WhatsApp supprimé garde son nom bloqué 30 jours.
- Ne jamais écrire ni afficher la rue du siège (domicile du dirigeant) : site, docs, jeux d'essai, notifications.
- Titres du site : `@theme inline` n'émet pas `--font-display` ; les règles CSS nomment `--font-fraunces` directement.
- Captures d'écran : `playwright-core` du projet voisin `the-core` (lecture seule) avec le Chrome installé.

## Identifiants utiles (non secrets)

| Quoi | Valeur |
| --- | --- |
| App Meta `albatre` | `1719378393157515` |
| Page Facebook Albâtre | `1412494955285967` |
| Compte publicitaire | `act_1418156557059642` |
| Formulaire Meta v4 (à utiliser) | `1790894645313941` |
| Formulaire Meta v3 (archivé le 9 décembre : bouton « Appeler » refusé par le dirigeant) | `987182534187443` |
| Formulaires Meta v2 et v1 (à archiver) | `2250583209143148`, `1082349851480034` |
| Campagne Meta (en pause) | `120251414522860507` |
| Ensemble de publicités | `120251414523930507` |
| Pubs « Corvée » et « Résultat » | `120251414540070507`, `120251414540250507` |
| Jeu de données CRM / pixel | `1039891141723446` |
| Domaine Resend `albatre-nettoyage.fr` (`eu-west-1`) | `125d5b77-416e-4722-9c92-4933c6069c4b` |

## Commandes

```
pnpm check            # lint + typage + tests (identique à l'intégration continue)
pnpm build            # build de production
pnpm demo             # application locale, données fictives (--port, --reset, --as employe)
pnpm smoke            # test de fumée de toutes les routes (arrêter pnpm demo avant)
pnpm eval:collecte    # agent 1 sur le vrai modèle (--faux-modele : hors ligne)
pnpm db:generate      # migration depuis schema.ts ; pnpm db:migrate pour l'appliquer
pnpm db:backup -- --verifier
```

Autres documents : `docs/architecture.md`, `docs/deploiement.md`, `docs/securite.md`, `docs/conformite.md`, `docs/whatsapp.md`, `docs/meta-lead-ads.md`, `docs/meta-publicite.md`, `docs/visibilite-locale.md`, `docs/demo-locale.md`.

## Journal (les plus récents en premier)

- **9 déc., 18 h – 18 h 30** — Vidéos des deux pubs remplacées par les versions avec musique de fond du dirigeant (`albatre_pub_CORVEE_finale.mp4`, `albatre_pub_RESULTAT_finale.mp4`) : envoi dans le compte publicitaire, nouvelles créations (mêmes textes, formulaire v4, même vignette), pubs toujours EN PAUSE ; anciennes créations gardées pour un retour arrière (`docs/meta-publicite.md`). Puis demande d'essai sur le formulaire v4 (`POST /{formulaire}/test_leads`, réf. Meta `1631829925363487`, numéro fictif) : dans le CRM en 4 s, consentement enregistré, Fontainebleau 7,6 km, assignée d'office à une assistante, alerte WhatsApp partie aux 2 destinataires, qualifiée en 10 s, pré-devis de 90 € « à valider », accusé SMS resté dans la file (rien d'envoyé). Réglage `contrat` écrit en base (valeurs déjà en vigueur, garantie « Zéro trace » comprise). Aucune modification de code.
- **9 déc., 1 h** — Publicité Meta préparée par l'API à la demande du dirigeant (documentation Meta relue, v27.0) : campagne, ensemble et 2 pubs vidéo créés EN PAUSE ; formulaire v4 créé (mêmes clés de questions que le v2 ; le v3, avec un bouton « Appeler », a été archivé : le dirigeant ne peut pas toujours décrocher) et ajouté à `collecte.formulairesMetaConsentementObligatoire` ; prix des textes recalculés par le moteur (maison de plain-pied 135 → 108 €, véranda 160 → 128 €) ; bénéficiaire et payeur affichés : « Albâtre ». Aucune modification de code.
- **8 déc., 17 h** — CRM sur `https://crm.albatre-nettoyage.fr` (sous-domaine IONOS, `A 76.76.21.21`, `CRM_URL` dans Vercel, redéploiement) ; taux « gros chantier » passé à 15 % ; deuxième assistante en place (`e009455` pour le code).
- **8 déc., 16 h 15** — En ligne : « Ma journée » (accueil des assistantes, `/ma-journee`, `/accueil` choisit l'accueil selon les droits) ; nouvelles demandes assignées chacune son tour (`notifications.assignerNouvellesDemandesA` devient une liste) ; rémunération des assistantes (table `commissions`, migration 0005, `src/lib/commissions`, écran `/gains`, réglage `remuneration`).
- **8 déc., 15 h 30** — En ligne : pictogrammes Phosphor (`d7ab3b8`). Assistante : réglage `notifications.assignerNouvellesDemandesA` (Réglages > Notifications) ; `ingestIncomingLead` assigne chaque nouvelle demande à cette personne si elle est active ; `sendCallbackAlert` prévient les propriétaires **et** la personne assignée. Sans migration (réglage JSON, `null` par défaut : rien ne change tant qu'il est vide).
- **8 déc., 14 h 30 – 15 h** — Demande du dirigeant (« les pictogrammes font trop IA ») : d'abord compris à tort comme « des emoji » (en ligne, `f2dc4fd`), puis corrigé : **pas d'emoji**, des pictogrammes professionnels. Jeu Phosphor (`@phosphor-icons/react`, MIT) dans `components/ui/icons.tsx` : `duotone` pour les objets, `fill` pour les états, `bold` pour les signes d'interface. Écran d'appel sans cadres ni fonds teintés, étapes en onglets soulignés, étiquettes et en-têtes de tableau en minuscules, plus de flèches dans les boutons ; script d'appel réécrit en français parlé. **Règle de style à garder** : jamais d'emoji, pas de tracés fins génériques, pas de capitales espacées, pas de cadre à filet de couleur, phrases courtes sans deux-points en série.
- **8 déc., 13 h 45** — CRM à la charte du site (demande du dirigeant) : les variables de `globals.css` (`:root`) portent l'Encre, l'Albâtre et la Veine pour toute l'application ; polices Inter / Fraunces / Sora chargées dans la mise en page racine ; titres de page en Fraunces ; logo Albâtre (`Logo`, taille `compact`) dans le menu, l'en-tête mobile, les pages de connexion et les pages publiques ; pages de connexion passées aux variables (plus de couleurs en dur) ; couleur par défaut `#1c2b3a` (réglage, manifeste, `themeColor`) ; filet doré sur l'entrée de menu en cours. `societe.couleurPrincipale` valait déjà `#1C2B3A` en base réelle.
- **8 déc., 11 h** — En ligne. Retours du relecteur : « véranda seule » passe l'étape 1 du formulaire, texte des photos (« réduites automatiquement », la réduction existait déjà), téléphone conseillé à l'étape 3, exemple Maison « avec un étage ». **Mode appel** pour les assistantes à distance : `/leads/[id]/appel` (bouton sur la fiche, services de vitres), 5 étapes (accroche, vitres, prix, créneau, conclure) avec les phrases remplies par la demande, prix du moteur (`callPrice`), demi-journées libres des 7 jours (`callSlots`, tournée du secteur), rendez-vous noté dans l'agenda, note d'appel, objections, messages à copier (SMS ; WhatsApp seulement si le client y a écrit en premier), repères, formule « Quatre saisons » proposée pour un passage unique ; un autre service que les vitres renvoie à la fiche. Logique : `lib/dashboard/call-sheet.ts` ; textes : `content/call-script.ts`. Sans migration.
- **8 déc., 3 h 30** — Le dirigeant valide tout ce qui lui était laissé (en ligne, `b8db184`). Moteur de prix : champs facultatifs de la grille `remiseDesLe2ePassage`, `minimumPonctuelCents`, `finDeChantierBp` (sans migration ; entrée `passage: "suivant"` ; devis et contrat donnent le prix des passages suivants) ; option du formulaire « Après des travaux ». Base réelle : fenêtres de toit 15 €, « jusqu'au 1er étage » +20 % (l'exemple « Maison » passe de 135 à 162 €), fin de chantier +40 %, remise dès le 2e passage, commerces 80 € en passage unique. Réglages > Site : carte « Promesses du site » (`site.whatsapp` = son 07, `devisSousHeures` = 24, `interventionWeekend`) → bouton WhatsApp, « devis gratuit sous 24 h », week-end. Offre de bienvenue en coupon (`ebb15f3`). Vidéo « On mouille » recoupée : elle commence quand la mousse masque le laveur.
- **8 déc., 2 h 30** — Retours d'un relecteur sur le site, corrections retenues (en ligne) : garantie « Zéro trace » (si `contrat.garantie` est réglée) dans les engagements et la FAQ, offre de bienvenue en cours sous le prix d'appel (`lib/site/offers.ts`, réglage `offreBienvenue`), minimum par passage à côté de « Dès … la fenêtre », question « s'il pleut », mention RC pro seulement si renseignée, bandeau cookies plus court sur téléphone, lien « Espace équipe » retiré du pied de page (CRM : albatre-crm.vercel.app) ; page Tarifs : « TVA non applicable, art. 293 B du CGI », « Minimum par passage appliqué » sur l'exemple, rappel du minimum, lien vers la grille. Laissé au dirigeant (prix et engagements) : remise dès le 2e passage, minimum des commerces, fenêtres de toit, lignes hauteur et fin de chantier, délai « 24 h », week-end, bouton WhatsApp, photos et vidéos à lui.
- **8 déc., 1 h 20** — Pied de page des emails : l'adresse affichée sur le site remplace celle du siège (la rue partait encore dans les emails). Maquettes des emails aux couleurs d'Albâtre validées par le dirigeant (bloc d'étoiles Google au-dessus de la carte de visite), 4 emails d'essai livrés à ses deux adresses ; rien n'est encore branché dans l'application (reste à coder : rendu HTML des modèles, modèle « rendez-vous confirmé », liens Google dans Réglages > Société).
- **8 déc., 0 h 30** — Demandes du dirigeant, en ligne (`73244da`) : email de contact `devis@albatre-nettoyage.fr` et site web = nouveau domaine (réglage Société) ; **le siège est son domicile : la rue ne doit plus apparaître** → retirée du pied de page, des données structurées (commune seule), de la politique de confidentialité, des jeux d'essai et des docs ; nouveau réglage `societe.adressePublique` (« 77000 Melun » en base réelle) pour les mentions légales ; devis et contrats inchangés ; « Un seul interlocuteur » → « Un suivi de bout en bout ».
- **7 déc., 21 h** — Domaine `albatre-nettoyage.fr` branché : DNS saisis par le dirigeant, site en HTTPS, `www` → domaine nu, `APP_URL` changée, Resend vérifié, clé d'envoi et `EMAIL_FROM` dans Vercel, production redéployée, email d'essai livré à `devis@albatre-nettoyage.fr`. WhatsApp client mis en attente (2e numéro dédié choisi).
- **7 déc., 19 h** — Menu hamburger sous 1024 px (`mobile-nav.tsx` ; sur téléphone l'appel passe de l'en-tête au menu) et photo de l'équipe dans le bandeau cookies (`CONSENT_PHOTO`, thème vitres). En ligne (`82e5649`), vérifié sur le vrai site à 320 et 390 px.
- **7 déc., 18 h 30** — Analyse de l'architecture : règles de `CLAUDE.md` respectées partout (vérifié par recherche dans le code). Corrigé : montants négatifs des alertes (« -12,-50 € »), mentions légales qui niaient le cookie publicitaire alors que le pixel est actif, `brand.ts` déplacé de `components/` vers `lib/dashboard/`, dépendances indirectes mises à jour (alertes critique et élevées de `pnpm audit` levées), `ETAT.md` raccourci (170 Ko → archive `docs/historique.md`) (`8d0d563`, en ligne).
