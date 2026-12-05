# Être trouvé en premier : Google, Gemini, PagesJaunes

Personne ne peut garantir la première place : Google et les assistants classent les entreprises locales surtout selon **la pertinence** (ce que tu fais), **la proximité** (ta zone) et **la notoriété** (avis, fiches, liens). Le site fait sa part (voir la fin) ; le reste se joue sur tes fiches, que toi seul peux gérer.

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
