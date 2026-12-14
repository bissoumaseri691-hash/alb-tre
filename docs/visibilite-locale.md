# Être trouvé en premier : Google, Gemini, PagesJaunes

Personne ne peut garantir la première place : Google et les assistants classent les entreprises locales surtout selon **la pertinence** (ce que tu fais), **la proximité** (ta zone) et **la notoriété** (avis, fiches, liens). Le site fait sa part (voir la fin) ; le reste se joue sur tes fiches, que toi seul peux gérer.

## Audit local du 14 décembre 2026 (OpenSEO, rapport « Audit SEO local »)

- **Fiche lue le 14 décembre** : nom « Albâtre », description vitres et 10 communes, lien du site avec `utm`, horaires 7 h–21 h tous les jours : bons. Restent : catégorie principale toujours « Services de nettoyage » (la modification du 12 décembre n'est pas passée), 0 avis, point de la fiche vers Guignes, à 31 km de Fontainebleau.
- **Grille Maps** « nettoyage de vitres », 3 × 3 points à 7 km d'écart centrée sur Fontainebleau (mobile) : absent des 9 points, alors que chacun affiche 20 fiches. Premier le plus souvent : BleauNet Services (4 points, adresse à Fontainebleau, 27 avis, catégorie générale). Au centre : Domicile Clean 1er (92 avis), Puralis 3e (18 avis, lancé fin 2025), Express'eau 5e avec 6 avis. « laveur de vitres » au centre : une seule fiche (Puralis).
- **Plan proposé** : (1) catégorie principale « Entreprise de nettoyage de vitres » (secondaires : Services de nettoyage, Service de nettoyage et d'entretien) ; (2) adresse réelle du siège à Melun, **masquée** (interrupteur « Afficher l'adresse aux clients » coupé), à la place du point de Guignes : décision du dirigeant à reprendre (le 12 décembre, l'adresse avait été laissée) ; jamais d'adresse de domiciliation sur la fiche (bureaux virtuels interdits par Google) ; (3) lien d'avis dans Réglages > Société, réponse à chaque avis, 20 avis réels d'ici fin mars 2027.

## Audit du 12 décembre 2026 (OpenSEO, projet « Albâtre »)

- **Site** : 26 pages lues, aucune erreur (pages indexables, une description et un h1 chacune, textes alternatifs, réponses en 0,15 à 0,3 s). Google en connaît déjà au moins 10 (recherche `site:albatre-nettoyage.fr`). Les adresses `/?frequence=…` et `/?service=…` renvoient vers l'accueil par leur lien canonique : normal.
- **Classement** (Google vu depuis Melun et Fontainebleau, 20 premiers résultats) : le site n'apparaît sur aucune de ces recherches : « laveur de vitres », « laveur de vitres melun », « nettoyage vitres melun », « laveur de vitres fontainebleau », « nettoyage vitres fontainebleau », « albatre nettoyage » (noyé dans les pages sur la pierre d'albâtre), « laveur de vitres crédit d'impôt ». Normal pour un domaine en ligne depuis le 7 décembre. Sur ces recherches, la carte Google (3 à 6 fiches) passe avant les sites ; « laveur de vitres » seul ne donne en dessous que des robots lave-vitres à acheter.
- **Corrigé dans le site** : h1 et descriptions des pages de commune en « Nettoyage de vitres à … » (« nettoyage de vitres » : 3 600 recherches par mois en France, « lavage de vitres » : 590 ; les trois premiers sur « nettoyage vitres melun » titrent ainsi). Titre de `/credit-impot` raccourci (77 caractères, coupé par Google).
- **Fiche Google lue le 12 décembre** : site web renseigné (fait), mais toujours « Albâtre - Service de nettoyage », catégorie « Services de nettoyage », description sur les canapés, matelas, fins de chantier et le Val-de-Marne, point placé vers Guignes, 0 avis, 5 photos. Ce sont les corrections du point 3 ci-dessous, sauf l'adresse : le dirigeant vise d'abord Fontainebleau et ses alentours aisés, Melun compris (18 km autour de Fontainebleau), et l'adresse masquée ne se modifie pas sans l'afficher ; on la laisse et on remplit la zone desservie. Nom et catégorie envoyés à Google le 12 décembre.
- **Sur la carte** : à Melun, Net And Go 77, Net Propreté, FVN Services, J M Soares, K-Vitres, Brillance-Net ; à Fontainebleau, BleauNet Services, MJ vitres, Express'eau, ECO CERF 77, VitroSoleil, Puralis.

## 0. Audit du 7 décembre 2026 (OpenSEO, Google vu depuis Melun) : à faire dans cet ordre

Le constat principal ci-dessous (adresse vercel.app non indexable) est réglé depuis le branchement du domaine, le 7 décembre.

**Constat principal : Google n'a le droit d'indexer aucune page du site.** Vercel ajoute l'en-tête `X-Robots-Tag: noindex` à toutes les réponses de l'adresse automatique `alb-tre-nniinn.vercel.app` (vérifié avec curl, y compris sur `robots.txt` et les fichiers statiques). Ce n'est pas le code : l'adresse du CRM, `albatre-crm.vercel.app`, ajoutée à la main dans Vercel, n'a pas cet en-tête. Résultat : le site n'apparaît dans les 20 premiers résultats d'aucune recherche testée, même « albâtre lavage de vitres ».

1. **Donner au site une vraie adresse** (domaine), puis `APP_URL` = cette adresse dans Vercel et redéployer. Libres le 7 décembre : `albâtre.fr` (accent : gênant à taper et dans les emails), `albatre-vitres.fr`, `albatre77.fr`, `albatre-melun.fr` (environ 8 à 15 € par an). `albatre.fr` est pris depuis 2017. Ne pas rediriger l'ancienne adresse : les webhooks Meta et Inngest y sont branchés. Solution gratuite et immédiate en attendant : ajouter dans Vercel une adresse choisie, par exemple `albatre-vitres.vercel.app` (comme pour le CRM), puis `APP_URL`.
2. **Google Search Console** sur la nouvelle adresse : validation DNS pour un domaine, ou balise (`GOOGLE_SITE_VERIFICATION` dans Vercel) pour une adresse vercel.app ; envoyer `sitemap.xml`. Même chose dans Bing Webmaster Tools (`BING_SITE_VERIFICATION`, ou import depuis Search Console) : ChatGPT et Copilot s'appuient sur Bing.
3. **Fiche Google** (aujourd'hui : « Albâtre - Service de nettoyage », 0 avis, 6 photos, aucun site web, absente des 20 premiers résultats Maps pour « nettoyage de vitres » autour de Melun) :
   - catégorie principale **« Entreprise de nettoyage de vitres »** (c'est celle des concurrents en tête : J M Soares 94 avis, K-Vitres 73 avis, YAK Clean 140 avis) ; garder « Service de nettoyage » en catégorie secondaire ;
   - nom : « Albâtre » seulement ;
   - **adresse** : la fiche est placée vers Guignes (environ 25 km à l'est de Melun) alors que l'adresse de l'entreprise est à Melun ; mettre l'adresse de Melun (masquée si tu ne reçois pas de clients) : la proximité compte beaucoup sur Maps ;
   - **site web** : l'adresse du site avec `?utm_source=google&utm_medium=fiche` ;
   - description : la fiche parle de canapés, matelas, fin de chantier, Val-de-Marne, Saint-Maur ; le site ne parle que de vitres autour de Melun et Fontainebleau. Aligner les deux sur ce que tu fais vraiment ;
   - **avis** : objectif 20 avis réels dans les premiers mois (demande à chaque client) ;
   - dans Réglages > Société > Présence en ligne : lien de la fiche `https://www.google.com/maps?cid=17515231980170057171` et lien d'avis `https://search.google.com/local/writereview?placeid=ChIJk3c6_x5BmKER0xWZsK-aEvM` (retrouvés par l'audit, même numéro de téléphone).
4. **Page Tarifs** : à activer dans Réglages > Site et prestations (voir « Ce que le site fait déjà »).

Demande mesurée (France, volumes mensuels Google estimés) : « nettoyage vitres » 14 800 (surtout des particuliers qui cherchent comment nettoyer eux-mêmes), « laveur de vitres » 9 900, « nettoyage de vitres » 3 600, « laveur de vitres particulier » 720, « nettoyage vitres particulier » 590, « lavage de vitres » 590, prix et tarifs (« prix laveur de vitres », « tarif nettoyage vitres »…) environ 800 au total, « nettoyage véranda » 260. Les recherches avec le nom d'une ville (« lavage de vitres melun ») sont trop rares pour être chiffrées : Google montre d'abord les fiches Maps proches, d'où l'importance de la fiche. Concurrents en première page sur « lavage de vitres melun » : laveurdecarreaux.com (1er), pagesjaunes.fr, mavitreclean.fr (« dès 5 €/vitre » dans le titre), cleanolia.fr, travaux.com. Sur Maps : J M Soares (Nandy), Moutinho Clean, Brillance-Net, K-Vitres (Corbeil). Un résumé IA de Google apparaît sur toutes ces recherches.

## 1. Ta fiche Google (le levier n° 1, et la source de Gemini)

Gemini, les réponses IA de Google et Google Maps s'appuient sur l'index Google et sur les fiches Google Business Profile.

- **Nom** : exactement « Albâtre », sans ajouter de ville ni de mot-clé (interdit par Google, risque de suspension de la fiche).
- **Catégorie principale** : le service de nettoyage de vitres (choisir la catégorie proposée par Google la plus proche).
- **Zone desservie** : les 10 communes du site. Pas d'adresse affichée si tu ne reçois pas de clients sur place.
- **Services** : les trois prestations du site (particuliers, commerces et bureaux, copropriétés), avec une phrase chacune.
- **Site web** : `https://<ton-domaine>/?utm_source=google&utm_medium=fiche`. Grâce à ce lien, l'encart « Origine » du CRM affichera « google / fiche » pour chaque demande venue de ta fiche.
- **Photos** : de vrais avant / après, ton véhicule, toi au travail. En ajouter régulièrement.
- **Avis** : c'est ce qui pèse le plus. Demande un avis à **chaque** client après l'intervention, et **réponds à tous** (même aux mauvais, poliment). Copie le lien « Demander des avis » dans Réglages > Société > Lien d'avis Google : le site l'affiche en pied de page (la phase 3 enverra la demande automatiquement après chaque intervention).
- **Publications** : une actualité par mois (une intervention, un conseil de saison tiré des pages communes).
- Dans Réglages > Société > Présence en ligne, colle le lien « Partager » de ta fiche : le site la déclare à Google comme étant la même entreprise.

## 2. PagesJaunes

- Crée ou revendique ta fiche gratuite dans l'espace professionnel de PagesJaunes, avec **le même nom, le même téléphone et la même zone** que sur Google et le site.
- Activité : nettoyage de vitres. Description : les trois prestations et tes communes. Photos. Quelques avis aussi.
- Site web : `https://<ton-domaine>/?utm_source=pagesjaunes&utm_medium=fiche` (le CRM affichera « pagesjaunes / fiche »).
- Les options payantes de mise en avant sont de la **publicité** : juge-les sur les demandes réellement reçues, visibles dans l'encart « Origine » du CRM.
- Colle le lien de ta fiche dans Réglages > Société > Présence en ligne.

## 3. Les assistants IA (Gemini, ChatGPT, Copilot, Siri)

- **Gemini** : il s'appuie sur Google, donc sur le point 1 et sur le site.
- **ChatGPT et Copilot** : ils s'appuient notamment sur Bing. Crée ta fiche **Bing Places** (import possible depuis ta fiche Google) et déclare le site dans **Bing Webmaster Tools** (envoyer `https://<ton-domaine>/sitemap.xml`).
- **Siri et Plans d'Apple** : crée ta fiche sur **Apple Business Connect**.
- **Être cité ailleurs** : un lien vers ton site depuis des partenaires (agences immobilières, syndics, artisans), la page des entreprises de ta commune, la presse locale.

## 4. La même identité partout

Même nom, même téléphone, même zone sur le site (Réglages > Société), Google, PagesJaunes, Bing, Apple, Facebook. Les incohérences font perdre des places.

## 5. Mesurer

- **Google Search Console** : déclarer le site et envoyer `sitemap.xml` (dès la mise en ligne).
- **CRM** : l'encart « Origine » de chaque demande dit d'où elle vient (recherche Google, fiche, PagesJaunes, publicité, flyer…).

## Ce qu'il ne faut jamais faire

- Ajouter des villes ou des mots-clés dans le nom de la fiche Google.
- Acheter ou fabriquer des avis : interdit en France (pratique commerciale trompeuse) et supprimé par Google.
- Copier-coller une même page en changeant le nom de la ville (le site a un test qui l'empêche).

## Ce que le site fait déjà

- Une page par commune et par prestation, au texte propre (pas de copier-coller).
- Données structurées lues par Google et les assistants : entreprise et zone, prestations, fil d'Ariane, questions fréquentes, liens vers tes fiches (`sameAs`).
- `sitemap.xml`, `robots.txt` (ouvert aux moteurs et aux assistants en production), `llms.txt` (résumé pour les assistants IA ; Google a dit ne pas s'en servir, d'autres le lisent).
- Pages rapides sur téléphone (affichage principal en moins d'une seconde mesuré en 4G lente simulée).
- Depuis le 7 décembre 2026 : titres des pages sur les mots les plus recherchés (« Laveur de vitres à Melun (77) », « Laveur de vitres pour particuliers à Melun »…), descriptions de 160 caractères au plus, page **/tarifs** (prix de la grille, exemples calculés par le moteur, questions fréquentes, données structurées des prix) activable dans Réglages > Site et prestations, mention « dès … la fenêtre » sur l'accueil et prix dans `/llms.txt` quand elle est activée, téléphone au format international dans les données structurées, balises de validation Search Console et Bing par variables d'environnement, lien direct vers `/demande` en pied de page.
