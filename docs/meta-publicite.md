# Agent 4 — publicité Meta : mise en service

L'agent 4 **lit** les résultats publicitaires (phase 4a) et propose (4c). Il n'écrit chez Meta qu'après votre
validation et si vous l'avez autorisé (4d) : mise en pause, pubs créées EN PAUSE ; l'activation est votre clic.
Documentation Meta vérifiée le 5 décembre 2026 (API Marketing v27.0, 4 novembre 2026) :
`/act_{id}/insights` au niveau `ad`, un jour par ligne, leads des formulaires instantanés
(`leadgen_grouped`), statut des pubs (`effective_status` : `DISAPPROVED`, `WITH_ISSUES`).

## Ce que fait l'agent, chaque heure (minute 15)

1. Copie les résultats par pub et par jour (3 derniers jours + aujourd'hui) dans `ad_snapshots`.
2. Alertes Telegram, une seule fois chacune :
   - dépense du jour au-dessus du seuil (Réglages > Publicité) ;
   - coût par lead du jour au moins deux fois la moyenne des 7 jours précédents (si 3 leads au moins sur ces 7 jours) ;
   - pub refusée ou en difficulté chez Meta.
3. À partir de l'heure du rapport (7 h par défaut), une fois par jour : rapport de la veille en 5 lignes —
   dépense, leads, qualifiés, signés, coût par signé sur 30 jours.

Écran **Publicité** (menu) : 30 derniers jours par pub, croisés avec le CRM (leads reçus, qualifiés,
devis validés, signés ; coût par devis et par signé). **Indicateurs** : dépense pub et coût par signé
par mois.

## À faire par le dirigeant

1. **Business Manager** (business.facebook.com) > Paramètres > Utilisateurs > **Utilisateurs système** :
   créer un utilisateur système, lui donner accès au **compte publicitaire** (lecture suffit pour l'instant)
   et à l'application Meta.
2. Générer un **jeton** pour cet utilisateur système avec la permission **`ads_read`**
   (`ads_management` en plus pour appliquer vos décisions chez Meta, voir 4d plus bas).
3. Vercel > Settings > Environment Variables : `META_ADS_ACCESS_TOKEN` = ce jeton (Production), puis redéployer.
4. Tableau de bord > **Réglages > Publicité** : identifiant du compte publicitaire (chiffres ; « act_ » accepté),
   plafond par jour, seuil d'alerte de dépense, heure du rapport.
5. Vérifier que le **fuseau du compte publicitaire** est celui des Réglages > Horaires (Europe/Paris) :
   les dates de Meta sont celles du compte.
6. Le compte doit être **en euros** (sinon l'agent s'arrête avec un message clair).
7. **Agents** : allumer l'agent 4. En simulation, il lit et envoie les messages Telegram préfixés « [SIMULATION] ».
8. Dans Meta, régler aussi un **plafond de dépenses du compte** (protection ultime, SPEC).

## API Conversions pour le CRM (4b)

Chaque heure, les étapes atteintes par les leads des formulaires Meta sont renvoyées au pixel :
« Demande reçue », « Lead qualifié », « Devis validé », « Devis signé » (documentation « Conversion Leads »
vérifiée le 5 décembre 2026 : `action_source = system_generated`, `custom_data.event_source = crm`,
`lead_event_source = In-house CRM`, `user_data.lead_id` = identifiant Meta du lead, 7 jours au plus).
Une étape part une seule fois (table `capi_events`) ; rien ne part en simulation.

À faire par le dirigeant :

1. Gestionnaire d'événements > le pixel (ou en créer un pour les étapes du CRM) > Paramètres > API Conversions :
   **générer un jeton** ; Vercel : `META_CAPI_ACCESS_TOKEN` = ce jeton.
2. Réglages > Publicité : **identifiant du pixel**.
3. Essai : Gestionnaire d'événements > Tester les événements : copier le code dans `META_CAPI_TEST_EVENT_CODE`,
   couper la simulation pour l'agent 4, qualifier un lead de test Meta, vérifier que l'étape apparaît, puis
   **vider `META_CAPI_TEST_EVENT_CODE`** (à retirer en production, dit Meta).
4. L'optimisation « Conversion Leads » ne s'active dans Meta qu'avec assez de volume (Meta : au moins 200 leads par mois) ;
   les étapes sont envoyées dès maintenant pour accumuler l'historique.

## Propositions de la semaine (4c)

Le lundi matin, dans « À valider » : couper une pub trop chère (coût par devis validé au-dessus du seuil après
le nombre de demandes réglé) et 3 à 5 variantes de texte inspirées de la pub la plus rentable (aucun prix,
aucun pourcentage, aucune promesse invérifiable : contrôlé par le code). Valider enregistre la décision ;
elle est ensuite appliquée chez Meta si vous l'avez autorisé (4d, ci-dessous), sinon c'est vous qui appliquez
dans le Gestionnaire de publicités. Visuels : seulement de vraies photos avant/après d'interventions dont le
client a donné son accord.

## Pixel du site et bandeau cookies (4e)

Dès qu'un identifiant de pixel est saisi dans Réglages > Publicité, le site affiche un bandeau de consentement.
Sans accord, le script de Meta n'est pas chargé ; avec accord : « PageView » sur chaque page et « Lead » après
l'envoi d'une demande. Le visiteur peut changer d'avis par le lien « Cookies » en bas de page.

## Appliquer vos décisions chez Meta (4d)

**Désactivé par défaut.** Réglages > Publicité > « Appliquer mes décisions chez Meta ». Une fois coché, et
seulement après votre validation dans « À valider » :

- **Couper** → la pub est mise en pause chez Meta.
- **Variantes** → une pub **EN PAUSE** par variante, dans le même ensemble de pubs que la pub source, avec la
  même image, le même lien et le même formulaire instantané ; seuls le texte, le titre et la description
  changent. Si vous modifiez les textes, gardez la forme « Variante N / Titre : / Texte : / Description : » ;
  ils sont recontrôlés (aucun prix, pourcentage, « garanti »…) et un seul texte refusé bloque tout. Pub source
  vidéo, carrousel ou à création dynamique : à faire à la main (l'écran le dit).
- **Activer** (écran Publicité, bouton « Activer », propriétaire) : l'application lit le budget quotidien de
  l'ensemble de pubs (ou de la campagne) chez Meta et **refuse au-dessus du plafond** de Réglages > Publicité,
  ou s'il n'y a qu'un budget total. Meta examine ensuite la pub avant diffusion.

Jamais de campagne, de budget ni de moyen de paiement touchés par l'application. Les campagnes et ensembles
de pubs se créent dans le Gestionnaire de publicités.

**Simulation** (agent 4 ou globale) : rien n'est changé chez Meta. Pour les variantes, Meta **vérifie** chaque
pub sans la créer (option `validate_only`) : c'est la bonne façon de tester la configuration.

Résultat de chaque décision : écran Publicité, carte « Décisions et suite chez Meta » (appliquée, simulation,
à faire à la main, erreur) ; les erreurs apparaissent aussi en rouge dans l'écran Agents.

À faire par le dirigeant :

1. Donner au jeton d'utilisateur système (`META_ADS_ACCESS_TOKEN`) la permission **`ads_management`** en plus
   de `ads_read`, et à l'utilisateur système un accès « gérer » au compte publicitaire.
2. **Premier essai sur un compte publicitaire de test**, agent 4 en simulation : valider des variantes, vérifier
   sur l'écran Publicité que Meta les accepte. Puis couper la simulation, valider une proposition « couper » sur
   une pub de test et vérifier la mise en pause dans le Gestionnaire.
   Deux points à confirmer à cet essai (la documentation de Meta n'est pas explicite) : le paramètre de statut
   (`status`) accepté en mise à jour, et les budgets lus en centimes.
3. Régler le **plafond de budget par jour** (Réglages > Publicité) et le plafond de dépenses du compte dans Meta.
4. Cocher « Appliquer mes décisions chez Meta ».

## Campagne créée par l'API le 9 décembre 2026 (en pause)

Créée à la demande du dirigeant, hors de l'application (appels directs à l'API Marketing v27.0, documentation relue
le jour même ; chaque création a d'abord été vérifiée avec `validate_only`). Le brouillon qu'il avait dans le
Gestionnaire n'est pas visible par l'API : la campagne a été créée à côté.

| Objet | Identifiant | Réglages |
| --- | --- | --- |
| Campagne « Albâtre – Vitres – Sud 77 – Formulaire » | `120251414522860507` | objectif Prospects (`OUTCOME_LEADS`), 15 € par jour au niveau de la campagne, `LOWEST_COST_WITHOUT_CAP` |
| Ensemble | `120251414523930507` | formulaires instantanés (`ON_AD`), « maximiser le nombre de prospects » (`LEAD_GENERATION`), point 48.4746 / 2.6793 (centre de la zone du CRM) + 18 km, 25 ans et plus, audience Advantage+, emplacements automatiques, bénéficiaire et payeur « Albâtre » |
| Pub « Corvée » | `120251414540070507` | vidéo `4589691668008340` (`albatre_pub_CORVEE_credit-impot.mp4`), création `2235420374027117` |
| Pub « Résultat » | `120251414540250507` | vidéo `2603287003787155` (`albatre_pub_RESULTAT_credit-impot.mp4`), création `2170324380235107` |
| Formulaire v5 | `1751878422945785` | « intention plus élevée », bouton « Voir le site » (voir `docs/meta-lead-ads.md`) |

Titre, description (« Devis gratuit sous 24 h »), bouton (`GET_QUOTE`) et texte se lisent sur la création
(`/{création}?fields=title,body,object_story_spec`). Les prix du texte sortent du moteur de prix (grille du
9 décembre) : s'ils changent, refaire les textes et le formulaire.

**Remplacer une vidéo** (une création ne se modifie pas) : envoyer le fichier sur
`graph-video.facebook.com/v27.0/act_…/advideos`, attendre `status.video_status = ready`, créer une nouvelle
création avec le même `object_story_spec` (nouveau `video_id`, `image_url` = une vignette de la vidéo), l'attacher
à la pub (`POST /{pub}` avec `creative={"creative_id":…}`), supprimer l'ancienne création. La pub reste en pause.
Aucune amélioration automatique n'est activée (musique comprise) ; Meta a attaché de lui-même un compte Instagram
« de substitution » de la Page : les pubs passent sur Instagram sous le nom de la Page.

**Vidéos remplacées le 9 décembre (18 h)** par les versions avec musique de fond choisies par le dirigeant (même
image, même voix ; musique environ 15 dB sous la voix, mesurée sur les fichiers). Mêmes textes, même formulaire,
même vignette (`image_hash` repris). Les anciennes créations, voix seule (`1142031181777555` pour « Corvée »,
`1158737703229914` pour « Résultat »), ne sont plus attachées à rien et n'ont pas été supprimées : elles servent de
retour arrière. Une autre musique pour « Corvée » reste dans Téléchargements (`albatre_pub_CORVEE_reserve-bad-hair.mp4`).

**Demande d'essai sur le formulaire v4 (9 décembre, 18 h 23)** : `POST /{formulaire}/test_leads` avec le jeton de
Page (réponses, case `consentement_recontact` cochée), réf. Meta `1631829925363487`. Arrivée dans le CRM en 4 s,
alerte WhatsApp envoyée, pré-devis préparé. Meta n'accepte qu'un prospect de test par formulaire : supprimer
celui-ci (`DELETE /{réf}`) avant d'en créer un autre, et sa fiche dans le CRM par le bouton RGPD.

**Brouillons du Gestionnaire (9 décembre, 19 h)** : le Gestionnaire du dirigeant affichait « Vérifier et publier (6) » :
son ancienne campagne WhatsApp, jamais publiée, et des « modifications non publiées » sur la campagne ci-dessus. Ces
brouillons ne se lisent ni ne se suppriment par l'API. Les publier lancerait l'ancienne campagne et pourrait écraser
les créations. Consigne : « Abandonner les brouillons », recharger, puis contrôler par l'API
(`act_…/campaigns` et `act_…/ads` : 1 campagne, 2 pubs, créations `2709518596165976` et `1472084821773279`).

**Pub refaite aux prix du crédit d'impôt (11 décembre, 21 h)**, à la demande du dirigeant, tout restant en pause :

- **Vidéos** : seule la carte de fin change (à partir de 13,7 s pour « Corvée », 13,5 s pour « Résultat »). Fond = image de la scène sans sous-titre, floutée et assombrie ; textes rendus en HTML (Inter, Sora, logo du site) puis posés par AVFoundation (`AVVideoCompositionCoreAnimationTool`) ; son d'origine gardé. Maison de plain-pied 170,50 € TTC en grand ; « 85,25 € après crédit d'impôt » à part et plus petit ; étage 204,60 € TTC ; véranda 198 € TTC ; mention « art. 199 sexdecies du CGI ». Plus de −20 %, de prix barré ni de « TVA non applicable ». Fichiers : `albatre_pub_CORVEE_credit-impot.mp4` et `albatre_pub_RESULTAT_credit-impot.mp4` (Téléchargements). **La voix n'a pas été vérifiée** : elle parle jusqu'à 19 s et peut encore annoncer l'ancienne offre.
- **Textes** : plus de −20 % ; les trois prix TTC du moteur, puis le crédit d'impôt dans une phrase à part (« la maison de plain-pied vous revient à 85,25 € », avance immédiate de l'Urssaf), premières interventions en janvier 2027. Titre « Corvée » : « Vos vitres lavées, 50 % en crédit d'impôt » ; « Résultat » inchangé. Mêmes vignettes, aucune amélioration automatique.
- **Formulaire v5** : mêmes questions, clés et case de consentement que le v4 ; intro aux nouveaux prix ; ajouté à `collecte.formulairesMetaConsentementObligatoire` (base réelle). v4, v2 et v1 archivés.
- Les anciennes créations (`2709518596165976`, `1472084821773279`, textes à −20 %) ne sont plus attachées et n'ont pas été supprimées.
