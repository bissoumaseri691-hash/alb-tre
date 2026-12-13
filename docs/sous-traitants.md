# Sous-traitants et destinataires techniques

Liste tenue à jour (SPEC « Conformité » : « liste tenue à jour, hébergement UE quand c'est possible, données minimales envoyées à l'IA »). Elle doit rester alignée avec la politique de confidentialité (`src/app/(public)/confidentialite/policy.ts`, constante `SUBPROCESSORS`).

**Colonne « À vérifier »** : chaque accord de traitement (DPA) et chaque garantie de transfert doit être confirmé sur le site du prestataire au moment de la souscription ; les liens ci-dessous sont des points d'entrée, pas une validation juridique.

| Prestataire | Rôle | Données concernées | Région / localisation | DPA et garanties (à vérifier) |
| --- | --- | --- | --- | --- |
| **Supabase** | Base Postgres, authentification, stockage des photos | Toutes les données du CRM | Région UE choisie à la création (Paris `eu-west-3` ou Francfort `eu-central-1`) ; société américaine | DPA : https://supabase.com/legal/dpa — guide RGPD : https://supabase.com/docs/guides/security/gdpr-compliance |
| **Vercel** | Hébergement de l'application | Données transmises lors des requêtes | Fonctions à Paris (`cdg1`) si réglé (défaut : Washington `iad1`) ; réseau de diffusion mondial ; société américaine | DPA : https://vercel.com/legal/dpa |
| **Inngest** | Orchestration des workflows | Identifiants techniques (UUID de lead, identifiant Meta du lead), sorties d'étapes sans coordonnées | Région UE non confirmée lors de la vérification (novembre 2026) | Conditions : https://www.inngest.com/terms — centre de confiance (DPA, sous-traitants) : https://trust.inngest.com |
| **Anthropic** | Modèle d'IA (extraction, rédaction, recherche web du site d'une entreprise prospectée) | Contenu de la demande, sans email ni téléphone complets, jamais d'identité ni de donnée bancaire ; pour la prospection : nom, commune, activité et SIREN de l'entreprise | États-Unis | Conditions commerciales et DPA : https://www.anthropic.com/legal/commercial-terms — vérifier la rétention et l'absence d'entraînement sur les données API |
| **Meta Platforms Ireland** | Formulaires instantanés, mesure publicitaire (API Conversions) | Réponses au formulaire ; étape atteinte par le lead | Irlande (UE), transferts vers les États-Unis | Conditions des publicités à formulaire et conditions de traitement des données : https://www.facebook.com/legal/terms/businesstools |
| **Resend** | Envoi des emails | Adresse email, contenu des messages | Envoi depuis `eu-west-1` (Irlande) si le domaine y est créé ; **données du compte stockées aux États-Unis** | DPA : https://resend.com/legal/dpa |
| **IONOS** | Boîte email de la société (`devis@`) : réponses des clients, envoi SMTP des emails de prospection B2B | Adresse email, contenu des messages | Union européenne | Contrat de sous-traitance (AVV/DPA) à accepter dans l'espace client IONOS ; vérifier le centre de données de la boîte |
| **Brevo** | Envoi des SMS | Numéro de téléphone, contenu des SMS | France / UE | DPA : https://www.brevo.com/legal/termsofuse/ (annexe traitement des données) |
| **Telegram** | Notifications internes à l'équipe | Prénom, service, montant, lien (jamais téléphone ni adresse) | Hors UE | Pas d'accord de traitement standard : d'où la limitation stricte du contenu (SPEC) |
| **Sentry** | Suivi des erreurs | Messages d'erreur masqués (ni email, ni téléphone, ni corps de requête, ni IP) | UE (Francfort) si l'organisation est créée dans la région UE — non modifiable ensuite | DPA : https://sentry.io/legal/dpa/ |
| **GitHub** | Code source, intégration continue | Aucune donnée client (tests sur données fictives) | États-Unis | Sans objet tant qu'aucune sauvegarde n'y est stockée |

## Prestataires prévus dans les phases suivantes

| Prestataire | Phase | Remarque |
| --- | --- | --- |
| Logiciel de facturation (à choisir), relié à une plateforme agréée | 2 | Reçoit les devis acceptés |
| Google Business Profile | 3 | Lecture des avis et brouillons de réponse validés par l'humain |
| API publiques (BODACC, BOAMP, Recherche d'entreprises, registre des copropriétés, Sitadel) | 5 | Sources publiques officielles, données professionnelles |

## Transferts hors UE

Pour chaque prestataire établi aux États-Unis, vérifier :

1. sa certification au **EU-U.S. Data Privacy Framework** (liste officielle : https://www.dataprivacyframework.gov/list) ;
2. à défaut, l'inclusion des **clauses contractuelles types** de la Commission européenne dans son DPA ;
3. la documentation de ce choix dans le registre (registre-traitements.md).

## Données minimales envoyées à l'IA (rappel)

- Jamais de pièce d'identité, de donnée bancaire ni de donnée sensible.
- Pas d'email ni de téléphone complets quand ils ne sont pas nécessaires (`maskEmail`, `maskPhone`, `firstNameOnly` dans `src/lib/crm/normalize.ts`).
- Le texte du client est encadré comme une donnée (`src/lib/ai/prompt.ts`).
- Chaque appel est journalisé dans `agent_runs` (12 mois).

## Mise à jour de cette liste

À chaque ajout ou changement de prestataire : mettre à jour ce fichier, `SUBPROCESSORS` dans `policy.ts`, le registre des traitements et la date de la politique de confidentialité (`POLICY_UPDATED_AT`).
