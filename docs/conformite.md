# Conformité : règle → garde-fou dans le code

Le cahier des charges (SPEC, section « Conformité ») exige que **chaque règle ait un garde-fou codé**, pas seulement une mention. Ce tableau relie chaque règle au code qui la met en œuvre et indique son état.

États : **Implémenté** (code et tests présents) · **Partiel** (une partie est en place) · **Prévu phase N** (phase du plan de construction).

> Ce document n'est pas un avis juridique. La politique de confidentialité, le registre des traitements et les mentions des devis doivent être relus par un professionnel (avocat, DPO, comptable).

## Règles de la section « Conformité »

| Règle (SPEC) | Garde-fou | Fichiers | État |
| --- | --- | --- | --- |
| **AI Act, art. 50** (applicable depuis le 2 août 2026) : dire qu'on échange avec une IA | Tout message automatique commence par « Assistant automatique de {nom de la société} » ; le préfixe est ajouté au rendu, même si le modèle l'oublie. Mention dans la politique de confidentialité (§4) | `src/lib/messaging/disclosure.ts` (`aiDisclosurePrefix`, `ensureAiDisclosure`), appliqué dans `src/lib/messaging/send.ts` ; `src/app/(public)/confidentialite/page.tsx` | Implémenté (messages) · chat du site : prévu (phase ultérieure) |
| **Démarchage téléphonique** des particuliers sans consentement interdit (depuis le 11 août 2026) | Aucune source de prospects particuliers ; seules les sources entrantes autorisent l'appel/SMS ; bouton « Appeler » seulement pour une demande entrante ou un contact pro | `src/lib/domain/index.ts` (`INBOUND_SOURCES`) ; fiche lead `/leads/[id]` | Partiel · bouton « Appeler » : phase 1, vague 2 |
| **Email de prospection B2B** : lié à la profession, information, désinscription simple | Lien de désinscription dans chaque email (variable `lien_desinscription`), page et lien « un clic » `/desinscription`, contrôle de `opt_outs` avant tout envoi, expéditeur identifiable (`EMAIL_FROM`) | `src/lib/messaging/opt-out.ts`, `unsubscribe.ts`, `templates.ts`, `send.ts` ; `src/app/(public)/desinscription/` | Implémenté (socle) · emails de prospection : prévu phase 5 |
| **Email aux particuliers** : consentement préalable, sauf client existant pour des services analogues | Champs de consentement par contact (date, texte exact, canal) ; envoi bloqué (`bloque`, motif `consentement_absent`) sans consentement pour relances et avis | `src/db/schema.ts` (`contacts.consent_*`) ; `src/lib/messaging/send.ts` (règles de consentement) | Implémenté |
| **RGPD** : information, conservation limitée (prospects : 3 ans après le dernier contact), droits d'accès et de suppression | Politique de confidentialité ; `contacts.last_contact_at` comme base de la purge ; purge automatique mensuelle ; export et suppression d'un contact en un clic ; registre des traitements | `src/app/(public)/confidentialite/` (projet) ; `src/db/schema.ts` ; `docs/registre-traitements.md` | Partiel · purge mensuelle et export/suppression : prévu phase 6 |
| **Cookies** : pixel Meta et traceurs publicitaires seulement après consentement | Aucun traceur publicitaire chargé à ce jour ; le pixel ne sera chargé qu'après accord via un bandeau | Aucun script tiers dans `src/app/layout.tsx` ; politique §9 | Implémenté (aucun traceur) · bandeau + pixel : prévu phase 4 |
| **Sous-traitants** (Supabase, Anthropic, Meta, Resend, Telegram…) : UE quand possible, liste à jour, données minimales vers l'IA | Liste tenue à jour ; hébergement UE (Supabase, Vercel `cdg1`, Sentry UE, Resend `eu-west-1`) ; masquage email/téléphone avant l'IA ; jamais de pièce d'identité ni de donnée bancaire ; erreurs masquées avant Sentry | `docs/sous-traitants.md` ; `src/lib/crm/normalize.ts` (`maskEmail`, `maskPhone`, `firstNameOnly`) ; `src/lib/observability/scrub.ts` | Implémenté |
| **Avis Google** : pas de sollicitation sélective, pas de contrepartie | Même message pré-approuvé envoyé à toutes les missions terminées, sans condition de satisfaction | Agent 3 (relances et avis) | Prévu phase 3 |
| **WhatsApp Business** : bot limité au service de ses propres clients | API officielle uniquement, périmètre restreint, passage à un humain | — | Prévu (phase ultérieure) |
| **Facturation électronique** (réception obligatoire depuis le 1er septembre 2026, émission PME/TPE au 1er septembre 2027) | Le système ne facture pas : le devis accepté est transmis au logiciel de facturation relié à une plateforme agréée | — (hors périmètre volontaire) | Implémenté par conception |
| **Devis** : mentions obligatoires, numérotation continue | Gabarit PDF validé par le comptable ; numéro séquentiel garanti par la base | `src/db/schema.ts` (`quotes`) ; moteur `src/lib/pricing` | Prévu phase 2 |

## Règles transverses (SPEC « Principes » et « Fiabilité, tests et sécurité »)

| Règle | Garde-fou | Fichiers | État |
| --- | --- | --- | --- |
| L'IA ne produit jamais un montant | Sorties IA validées par des schémas Zod sans champ de prix ; prix calculé par une fonction pure testée | `src/lib/ai/structured.ts` ; `src/lib/pricing` | Implémenté (IA) · moteur de prix : phase 2 |
| Aucun message sortant sans validation, sauf modèle pré-approuvé | Un modèle sans `templates.approved_at` crée une demande dans `approvals` au lieu d'envoyer | `src/lib/messaging/send.ts` | Implémenté |
| Chaque appel IA journalisé (entrée, sortie, modèle, coût) | `callStructured` écrit une ligne `agent_runs` à chaque tentative ; coût en micro-euros | `src/lib/ai/structured.ts`, `src/lib/agents/runs.ts` | Implémenté |
| Coupe-circuits : interrupteur, simulation, plafond IA mensuel | Contrôle avant chaque action ; simulation = écriture en base sans envoi ; agents non critiques arrêtés au-delà du plafond | `src/lib/agents/control.ts`, `src/lib/ai/monthly-cost.ts` | Implémenté |
| Secrets uniquement dans l'environnement, jamais dans les journaux | Lecture centralisée ; erreurs de configuration listant les noms seulement ; masquage des clés connues dans les journaux et Sentry | `src/lib/env.ts` ; `src/lib/observability/scrub.ts` | Implémenté |
| Signature des webhooks Meta (`X-Hub-Signature-256`) | Vérification HMAC SHA-256 avec la clé secrète de l'app avant tout traitement | `src/lib/meta` (`verifyMetaSignature`), `src/app/api/webhooks/meta/route.ts` | Implémenté |
| Row Level Security sur toutes les tables | RLS activée sans politique ; test qui l'échoue si une table l'oublie | `src/db/schema.ts`, `tests/foundation.test.ts` | Implémenté |
| Double facteur pour le propriétaire | Niveau `aal2` exigé côté serveur pour le rôle propriétaire | `src/lib/auth` | Implémenté |
| Telegram : prénom, service, montant, lien uniquement | Format de notification fermé | `src/lib/notify` | Implémenté |
| Idempotence (rien ne part deux fois) | `(source, source_ref)` unique ; identifiants d'événements Inngest déterministes ; `messages.idempotency_key` unique | `src/db/schema.ts`, `src/inngest/client.ts`, `src/lib/messaging/send.ts` | Implémenté |
| Texte client = donnée, jamais instruction | Texte client encadré dans des balises dédiées et signalé comme donnée dans les prompts ; sortie restreinte par Zod | `src/lib/ai/prompt.ts` ; agent 1 | Implémenté (socle) · test d'injection de l'agent 1 : phase 1, vague 2 |
| Journal conservé 12 mois ; erreurs dans Sentry | `agent_runs` ; Sentry sans données personnelles (masquage, `dataCollection` coupé) | `src/lib/observability/` ; purge des journaux | Partiel · purge à 12 mois : phase 6 |
| Sauvegarde quotidienne, test de restauration trimestriel | Procédure documentée | `docs/deploiement.md` §6–7 | Procédure écrite · à exécuter |
| Staging sans vraies données clients | Projets séparés, redirection des emails et SMS, comptes de test Meta | `docs/deploiement.md` §2 ; `EMAIL_REDIRECT_TO`, `SMS_REDIRECT_TO` | Implémenté (redirection) · discipline à tenir |
