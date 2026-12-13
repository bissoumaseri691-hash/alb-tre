# Alerte de rappel par WhatsApp : mise en place

But : dès qu'une demande arrive (formulaire du site ou publicité Meta), tu reçois un WhatsApp « Nouvelle demande, rappelez dans les 5 minutes » avec le prénom, la prestation, la commune et un bouton qui ouvre la fiche (bouton « Appeler » dessus). Si personne n'a rappelé, relance à 5 puis 15 minutes, aux heures d'appel seulement.

Tant que WhatsApp n'est pas prêt, l'alerte part par **Telegram** (secours). Rien d'autre à faire côté application : le code est en place (`src/lib/notify/callback.ts`, `src/inngest/callback.ts`).

Documentation officielle vérifiée le 5 décembre 2026 : [envoi de messages](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages/), [modèles](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components.md), [numéros de téléphone](https://developers.facebook.com/docs/whatsapp/cloud-api/phone-numbers).

## 1. Ce qu'il te faut

- Un **compte Meta Business** (business.facebook.com) : le même que pour les publicités Meta.
- Un **numéro d'envoi** : un numéro qui recevra un code de vérification par SMS ou appel. **Pas ton WhatsApp personnel** (un numéro actif sur l'application WhatsApp classique est refusé tant qu'il n'est pas supprimé de WhatsApp). Le plus simple : une carte SIM dédiée à petit prix ou un numéro fixe. Un numéro déjà sur **WhatsApp Business** (application) peut aussi servir : Meta permet de l'utiliser en même temps dans l'application et dans l'API.
- Un **moyen de paiement** dans WhatsApp Manager : chaque alerte est un message « utilitaire » facturé par Meta (environ 2 à 4 centimes en France, à vérifier sur la grille de Meta).
- Le numéro qui **reçoit** l'alerte : ton numéro WhatsApp habituel, à saisir dans le CRM (étape 5).

## 2. Créer l'application et ajouter le numéro

1. developers.facebook.com > **Mes apps** > Créer une app > type **Business**, rattachée à ton compte Meta Business.
2. Ajouter le produit **WhatsApp**. Meta crée un compte WhatsApp Business.
3. WhatsApp > **Configuration de l'API** > Ajouter un numéro de téléphone : nom affiché « Albâtre », catégorie « Services aux entreprises », puis code de vérification.
4. Noter le **Phone number ID** (identifiant numérique du numéro, pas le numéro lui-même).

## 3. Créer les deux modèles (WhatsApp Manager > Modèles de message)

> **Mise en service du 6 décembre 2026 (numéro de test de Meta)** : les modèles ont été créés par l'API (`POST /{waba-id}/message_templates`). Meta a **reclassé en MARKETING** les deux textes ci-dessous (probablement « le plus de chances de décrocher le devis » et la formulation de la relance) ; un message marketing peut être limité par WhatsApp, ce qui ne convient pas à une alerte. Modèles retenus, en **Utilitaire**, et réglés dans Réglages > Notifications :
>
> - `nouvelle_demande_recue` : « Nouvelle demande de devis reçue : {{1}}, {{2}} à {{3}}. Ouvrez la fiche pour rappeler le client. »
> - `demande_en_attente_rappel` : « Demande de devis toujours en attente d’appel : {{1}}, {{2}} à {{3}}, reçue il y a {{4}} minutes. Ouvrez la fiche pour rappeler le client. »
> - bouton des deux : « Ouvrir la fiche », URL `https://albatre-crm.vercel.app/leads/{{1}}` (ancienne adresse du CRM : elle renvoie vers `https://crm.albatre-nettoyage.fr` en gardant la fiche, ne jamais la retirer du projet Vercel tant que les modèles pointent dessus).
>
> Le jour d'un vrai numéro (compte WhatsApp différent), recréer ces deux modèles sur le nouveau compte : les modèles ne passent pas d'un compte à l'autre.

Textes d'origine (reclassés en marketing, conservés pour mémoire) :

Catégorie **Utilitaire**, langue **Français** (`fr`). Les noms doivent être exactement ceux-ci (sinon, les changer dans Réglages > Notifications).

**Modèle `alerte_nouvelle_demande`**

- Corps :
  `Nouvelle demande de devis : {{1}}, {{2}} à {{3}}. Rappelez dans les 5 minutes : c'est le moment où vous avez le plus de chances de décrocher le devis.`
- Exemples demandés par Meta : `Camille`, `Lavage de vitres (logement)`, `Fontainebleau`.
- Bouton : **Visiter le site web**, texte `Ouvrir la fiche`, URL **dynamique** : `https://<ton-domaine>/leads/{{1}}` (exemple : `https://<ton-domaine>/leads/0b6e2f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b`).

**Modèle `relance_rappel`**

- Corps :
  `Toujours pas rappelé : {{1}}, {{2}} à {{3}}. Demande reçue il y a {{4}} minutes.`
- Exemples : `Camille`, `Lavage de vitres (logement)`, `Fontainebleau`, `5`.
- Même bouton que le premier modèle.

Le domaine est celui du site en ligne (Vercel) : créer les modèles une fois le domaine choisi. L'approbation prend en général de quelques minutes à 1 ou 2 jours.

## 3 bis. Les autres notifications internes (13 décembre 2026)

Demande du dirigeant (son compte Telegram est limité) : devis à valider, erreurs des agents, rapports de la publicité et de la veille, purge RGPD… partent aussi par WhatsApp, aux **propriétaires** seulement (numéro de leur compte), Telegram en secours. Code : `notifyOwners` (`src/lib/notify/owners.ts`), format `formatWhatsAppNotification` (`src/lib/notify/format.ts`). Rien ne part tant que le réglage « Modèle WhatsApp des autres notifications » (Réglages > Notifications, `notifications.whatsappModeleNotification`) est vide.

Modèle à créer (une seule fois, par l'API ou WhatsApp Manager), catégorie **Utilitaire**, langue `fr`, nom `alerte_equipe_crm` :

- Corps : `Alerte de votre compte CRM Albâtre : {{1}}. Détail : {{2}}. Ouvrez le CRM pour la traiter.`
- Exemples : `Pré-devis à valider`, `Marie, Lavage de vitres (logement), 170,50 €`.
- Bouton URL dynamique, texte `Ouvrir le CRM`, URL `https://crm.albatre-nettoyage.fr/{{1}}`, exemple `a-valider`.

{{1}} est le titre (« Pré-devis à valider », « [SIMULATION] … »), {{2}} le détail sur une ligne (prénom, prestation, commune, montant, nombre ou chiffres de la pub ; jamais de coordonnée), le bouton reçoit le chemin dans le CRM sans la barre du début (`leads/<id>`, `a-valider`, `reglages?onglet=societe`). La documentation de Meta (vérifiée le 13 décembre 2026) dit seulement que la variable du bouton est ajoutée à la fin de l'adresse et que les caractères spéciaux doivent être encodés : les `/`, `?` et `=` des chemins sont à confirmer au premier envoi réel. Une fois le modèle approuvé, écrire son nom dans le réglage. Si Meta le reclasse en « Marketing » (il le fait seul depuis avril 2025), il part quand même, mais WhatsApp peut en limiter le nombre.

## 4. Jeton permanent

1. business.facebook.com > Paramètres > **Utilisateurs système** > Ajouter (rôle Admin).
2. Lui attribuer l'app et le compte WhatsApp (contrôle total).
3. **Générer un jeton** pour l'app, permissions `whatsapp_business_messaging` et `whatsapp_business_management`, sans expiration.
4. Le copier **directement dans Vercel** (variables d'environnement), jamais dans un message ni dans le code :
   - `WHATSAPP_ACCESS_TOKEN` = le jeton ;
   - `WHATSAPP_PHONE_NUMBER_ID` = l'identifiant de l'étape 2.

## 5. Dans le CRM

- **Réglages > Utilisateurs** : ton numéro de téléphone (celui de ton WhatsApp). C'est lui qui reçoit l'alerte.
- **Assistante qui rappelle les clients** (8 décembre 2026) : lui créer un compte « employé » avec son numéro WhatsApp, puis la choisir dans Réglages > Notifications > « Assigner chaque nouvelle demande à ». Chaque demande lui est alors assignée à l'arrivée et elle reçoit l'alerte en plus de toi. **Tant que l'envoi passe par le numéro de test de Meta**, son numéro doit d'abord être ajouté à la liste des destinataires autorisés (5 au plus) : developers.facebook.com > l'app > Cas d'utilisation > WhatsApp > Personnaliser > bloc « Envoyez un message depuis votre numéro de test » > liste « Destinataire » (menu constaté le 8 décembre 2026 ; ne pas passer par « Configuration de la production » ni « Ajoutez votre numéro de téléphone WhatsApp », réservés à un vrai numéro d'envoi) ; Meta lui envoie un code sur WhatsApp, à saisir pour valider. Sans cela, Meta refuse l'envoi (erreur 131030).
- **Réglages > Notifications** : « Alerte de rappel » cochée, relances `5, 15`, noms des modèles. L'écran indique si WhatsApp est bien configuré et combien de propriétaires ont un numéro.
- Secours **Telegram** : créer le bot avec @BotFather (`TELEGRAM_BOT_TOKEN` dans Vercel) et renseigner ton identifiant Telegram dans Réglages > Utilisateurs.

## 6. Tester

Envoyer une demande depuis le site avec ton propre prénom. L'alerte arrive en quelques secondes ; l'historique de la fiche affiche « Équipe prévenue ». Ajouter une note d'appel ou passer la demande en « Contacté » arrête les relances.

## Ce que l'alerte contient (et ne contient jamais)

Prénom, prestation, commune, minutes écoulées (relance) et le lien vers la fiche. **Jamais** le téléphone, l'email ni l'adresse du client : les messages WhatsApp passent par les serveurs de Meta (décision du dirigeant du 5 décembre 2026, inscrite dans la politique de confidentialité).
