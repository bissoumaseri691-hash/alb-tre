# Mise en place de Meta Lead Ads (agent 1)

Chaîne technique : formulaire instantané Facebook/Instagram → webhook `leadgen` de la Page → `POST /api/webhooks/meta` (signature `X-Hub-Signature-256` vérifiée) → événement Inngest `collecte/meta.leadgen` (identifiant déterministe, donc sans doublon) → lecture du lead via l'API Graph → conversion en demande (`mapMetaLeadToIncoming`) → CRM. Code : [`src/lib/meta`](../src/lib/meta) et [`src/app/api/webhooks/meta/route.ts`](../src/app/api/webhooks/meta/route.ts).

> **Vérifié en novembre 2026** dans la documentation Meta for Developers : « Lead Ads — Webhooks integration », « Retrieving leads », « Webhooks — Getting started ». Les exemples officiels utilisent l'API Graph **v27.0** (valeur par défaut du code, modifiable par `META_GRAPH_VERSION`). Meta change régulièrement versions, permissions et écrans : **revérifier avant chaque mise en place** et noter ici ce qui a changé.

## Points confirmés et points à confirmer

| Sujet | Ce que dit la documentation (nov. 2026) | À confirmer |
| --- | --- | --- |
| Produits de l'app | Webhooks (objet **Page**, champ **leadgen**) ; la page « Webhooks integration » cite aussi Facebook Login et le SDK JavaScript | Selon le type d'app créé (« Business »), le produit « Facebook Login for Business » peut remplacer Facebook Login |
| Permissions | `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata` (abonnement webhook), `pages_manage_ads` ; `ads_management` pour les identifiants de campagne, d'ensemble et de publicité | Niveau d'accès (« Advanced Access ») et examen de l'app (App Review) nécessaires pour une Page qui n'appartient pas au compte développeur |
| Jeton | Jeton de **Page** (ou d'utilisateur) émis par une personne pouvant **faire de la publicité** sur la Page ; un jeton de Page **longue durée** est recommandé pour les webhooks | Jeton d'**utilisateur système** du Business Manager (non décrit dans ces pages, mais recommandé par le cahier des charges pour l'agent 4) |
| Webhook | Vérification `GET` (`hub.mode=subscribe`, `hub.verify_token`, renvoi de `hub.challenge`) ; notifications `POST` signées en SHA-256 avec la clé secrète de l'app, en-tête `X-Hub-Signature-256: sha256=…` ; HTTPS avec certificat valide | — |
| Rejeux | Livraison réessayée pendant 36 heures en cas d'échec ; jusqu'à 1000 changements par notification ; le dédoublonnage incombe à l'application | — (géré : identifiant Inngest `meta-leadgen-<leadgen_id>` + contrainte unique `(source, source_ref)`) |
| Outil de test | Outil de test des leads : https://developers.facebook.com/tools/lead-ads-testing | Signalé comme instable en 2026 par plusieurs sources tierces ; à défaut, créer un lead de test depuis l'aperçu du formulaire |

## 1. Prérequis côté Meta

1. **Business Manager vérifié** (Meta Business Suite) propriétaire de la **Page** et du **compte publicitaire**.
2. Compte **Meta for Developers** du dirigeant (avec double authentification).
3. Deux Pages distinctes recommandées : une Page de **test** (staging) et la Page réelle (production).

## 2. Créer l'application Meta

1. https://developers.facebook.com/apps > *Créer une app* > type **Business**, rattachée au Business Manager.
2. Ajouter le produit **Webhooks**.
3. *Paramètres* > *Général* : relever la **clé secrète** → `META_APP_SECRET` (jamais dans le code). Renseigner l'URL de la politique de confidentialité : `https://<domaine>/confidentialite`.
4. Une app par environnement (staging, production) pour ne jamais mélanger les données.

## 3. Configurer le webhook

1. Choisir une valeur aléatoire pour `META_WEBHOOK_VERIFY_TOKEN` (ex. `openssl rand -hex 24`) et la mettre dans les variables Vercel de l'environnement.
2. Déployer, puis dans l'app : *Webhooks* > objet **Page** > *S'abonner à cet objet* :
   - URL de rappel : `https://<domaine>/api/webhooks/meta`
   - Jeton de vérification : la valeur de `META_WEBHOOK_VERIFY_TOKEN`
   - Meta appelle l'URL en `GET` ; la route renvoie `hub.challenge` si le jeton correspond.
3. Abonner le champ **`leadgen`**.

## 4. Installer l'app sur la Page et obtenir le jeton

1. Obtenir un jeton d'utilisateur avec les permissions listées plus haut (Explorateur de l'API Graph, ou connexion via l'app), puis l'échanger contre un **jeton de Page longue durée**.
2. Installer l'app sur la Page (sans cela, **aucune notification n'est envoyée**) :

   ```bash
   curl -i -X POST "https://graph.facebook.com/v27.0/<PAGE_ID>/subscribed_apps?subscribed_fields=leadgen&access_token=<JETON_DE_PAGE>"
   # Réponse attendue : {"success": true}
   curl -i "https://graph.facebook.com/v27.0/<PAGE_ID>/subscribed_apps?access_token=<JETON_DE_PAGE>"
   # Doit lister l'app ; une liste vide signifie qu'elle n'est pas installée.
   ```

   Ne pas coller ces commandes (avec le jeton) dans un outil partagé ni un ticket.
3. Mettre le jeton de Page dans `META_PAGE_ACCESS_TOKEN`.
4. Dans Meta Business Suite > *Paramètres de l'entreprise* > *Intégrations* > **Accès aux prospects** (Leads Access Manager) : donner à l'app l'accès aux prospects de la Page. Sans cela, la lecture du lead échoue (erreur de permission traitée comme une action humaine par le code).

## 5. Le formulaire instantané

Questions à configurer (SPEC « Formulaires Meta à configurer ») :

| Question | Type conseillé | Clé de question Meta (exemple) | Champ de la fiche |
| --- | --- | --- | --- |
| Nom complet | Prérempli Meta | `full_name` | `full_name` |
| Email | Prérempli Meta | `email` | `email` |
| Téléphone | Prérempli Meta | `phone_number` | `phone` |
| Code postal | Prérempli Meta | `post_code` / `zip_code` | `postcode` |
| Type de bien | Choix multiples (appartement, maison, bureau, local commercial, parties communes) | `type_de_bien` | `type_de_bien` |
| Service | Choix multiples (libellés du catalogue : fin de bail, après travaux, canapé…) | `service` | `service` |
| Surface (m²) | Réponse courte | `surface` | `surface_m2` |
| Date souhaitée | Réponse courte ou choix (« dès que possible », « dans le mois »…) | `date_souhaitee` | `date_souhaitee` |

**Case de consentement** (mention légale personnalisée, *Custom disclaimer*, case à cocher) — texte exact :

> J'accepte d'être recontacté par `[NOM_SOCIETE]` par téléphone, SMS ou email au sujet de ma demande

- Le texte doit être **identique** au réglage `collecte.texteConsentementMeta` (où `{{nom_societe}}` est remplacé par le nom de la société) : c'est ce texte exact qui est conservé dans `contacts.consent_text`. Toute modification du formulaire doit être reportée dans *Réglages*, et inversement.
- Le consentement est lu dans `custom_disclaimer_responses` (case cochée → consentement daté de la création du lead). La documentation ne décrit précisément que les cases **facultatives** ; si aucune réponse n'est renvoyée, le code ne présume pas le consentement et demande une confirmation humaine (voir l'en-tête de `src/lib/meta/mapping.ts`).
- Politique de confidentialité du formulaire : `https://<domaine>/confidentialite`.

## 6. Correspondance des questions (réglage, pas de code)

La correspondance « clé de question Meta → champ de la fiche » est le réglage **`collecte.correspondanceFormulaireMeta`** (*Réglages* > Collecte). Valeur par défaut :

```json
{
  "full_name": "full_name", "first_name": "first_name", "last_name": "last_name",
  "email": "email", "phone_number": "phone",
  "post_code": "postcode", "zip_code": "postcode", "city": "city", "street_address": "address",
  "type_de_bien": "type_de_bien", "service": "service", "surface": "surface_m2",
  "date_souhaitee": "date_souhaitee"
}
```

Formulaire **v5** (11 décembre 2026, id `1751878422945785`, créé par l'API : mêmes questions, clés et case de consentement que le v4, intro aux prix du crédit d'impôt ; v4, v2 et v1 archivés le même jour).

Formulaire **v4** (9 décembre 2026, id `1790894645313941`, créé par l'API : mêmes questions et mêmes clés que le v2, intro avec les prix du moteur, écran de remerciement avec le bouton « Voir le site », politique de confidentialité sur `albatre-nettoyage.fr`). Le v3 (`987182534187443`, bouton « Appeler ») a été archivé le jour même. Tout nouveau formulaire doit être ajouté à `collecte.formulairesMetaConsentementObligatoire`, sinon le consentement n'est pas enregistré sur la fiche.

Formulaire **v2** (7 décembre 2026, id `2250583209143148`) : clés `type_de_bien` (options `maison`, `appartement`, `commerce_bureaux`, `copropriete`), `nombre_de_vitres` → `quantity`, `frequence` → `frequence` (options `une_fois`, `semestriel`, `trimestriel`, `mensuel`), `date_souhaitee`. Le type de lieu et la fréquence sont enregistrés dans `leads.options.indications` et repris par le moteur de prix.

Les **clés** sont celles que Meta renvoie dans `field_data[].name` : pour une question personnalisée, Meta génère une clé à partir du libellé (elle peut différer de l'exemple). Pour la connaître : créer un lead de test (§7), puis lire le lead brut conservé dans la fiche (`leads.raw_payload`), et ajouter la clé au réglage. Champs cibles acceptés : voir `META_TARGET_FIELDS` dans `src/lib/meta/mapping.ts`. Une réponse non reconnue n'est jamais perdue : elle reste dans les réponses brutes et l'extraction IA de l'agent 1 s'en sert.

## 7. Tester

1. **Staging uniquement** (Page de test), mode simulation activé.
2. Ouvrir l'outil de test des leads https://developers.facebook.com/tools/lead-ads-testing, choisir la Page et le formulaire, *Créer un lead*, puis suivre l'état de la livraison dans l'outil.
3. Vérifier (critère d'acceptation de la phase 1) :
   - le lead apparaît dans le pipeline **en moins d'une minute** ;
   - le consentement et son texte exact sont enregistrés ;
   - **rejouer** la livraison depuis l'outil ne crée **aucun doublon** ;
   - une requête sans signature valide sur `/api/webhooks/meta` est refusée.
4. Supprimer les leads de test dans l'outil (seul leur créateur peut le faire).

## 8. Exploitation

- **Jeton expiré ou permission retirée** : les codes d'erreur Meta 190/102 (jeton), 10 et 200–299 (permission) arrêtent le traitement et alertent un humain ; renouveler le jeton puis rejouer depuis Inngest.
- **Changement de version de l'API Graph** : surveiller le journal des modifications Meta ; tester en staging avec `META_GRAPH_VERSION` avant de changer la valeur par défaut du code.
- **Rotation de la clé secrète de l'app** : mettre à jour `META_APP_SECRET` puis redéployer ; les notifications signées avec l'ancienne clé seront refusées (Meta les rejoue pendant 36 heures).
