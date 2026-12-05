# Agent 1 — collecte et qualification

Transforme chaque demande entrante (Meta Lead Ads, formulaire du site) en fiche complète, sans jamais annoncer de prix, de délai ferme ni de disponibilité (SPEC « Agent 1 »).

Principe : **l'IA remplit des champs, le code décide.** Le modèle ne fait qu'extraire des champs dans un schéma strict (`schema.ts`, aucun champ de prix, de remise, de délai ni d'action). La décision (`decide.ts`) est une fonction pure testée sur table.

## Enchaînement

1. **Contrôle** (`checkCollecteControl`) : agent arrêté ou plafond IA atteint → la demande reste « nouveau », événement `agent_bloque`, propriétaires prévenus une fois.
2. **Géocodage** du lieu saisi (`geocodeLeadStep`). Un refus hors zone ne repose jamais sur un lieu deviné (voir l'en-tête de `location.ts`).
3. **Extraction IA** (`extractLeadStep`) : un appel au plus, entrée minimisée (`minimize.ts` : ni nom, ni email, ni téléphone), texte du client encadré comme donnée non fiable. Le formulaire prime, l'IA ne remplit que les champs vides. Deux sorties invalides → `sortie_ia_invalide`, un humain prend la main.
4. **Géocodage** du lieu trouvé par l'IA, si le formulaire n'en donnait pas.
5. **Décision et effets** (`decideAndApplyStep`) dans cet ordre : spam / candidature / démarchage → `rejete` ; autre chose qu'une demande de devis → reste « nouveau », humain prévenu ; doublon ouvert → `rejete` ; hors catalogue → `rejete` ; hors zone → `rejete` + refus poli ; champs manquants → `a_completer` + un message de complément ; sinon `qualifie` + accusé de réception.

Chaque étape est idempotente : statut changé sous verrou depuis le statut attendu, clé d'idempotence par message, identifiant d'événement déterministe, marqueurs `data.ref` pour l'historique et Telegram. Un statut posé par une personne n'est jamais modifié par l'agent.

## API (src/agents/collecte/index.ts)

Toutes les fonctions reçoivent leurs dépendances et ne renvoient que des identifiants et des statuts (jamais de donnée personnelle dans une sortie d'étape Inngest).

```ts
type CollecteDeps = { db; llm; geocoder; messaging; telegram; appUrl; now: () => Date; emit: (e: CollecteEmittedEvent) => Promise<void>; reportError? };
type CollecteEmittedEvent = { type: "lead_recu" | "complement_demande" | "lead_qualifie"; leadId: string; id: string };

ingestMetaLead({ db, graph, now }, change: LeadgenChange): Promise<{ leadId; created }>
checkCollecteControl(deps, leadId): Promise<{ canRun; reason?: "agent_arrete" | "plafond_ia_atteint" }>
geocodeLeadStep(deps, leadId): Promise<{ status: "ok" | "introuvable" | "absent" | "deja_fait" }>
extractLeadStep(deps, leadId): Promise<{ status: "ok" | "sortie_invalide" | "agent_arrete" | "plafond_ia_atteint" | "deja_fait" }>
decideAndApplyStep(deps, leadId): Promise<{ outcome: "rejete" | "a_completer" | "qualifie" | "humain" | "inchange"; reason?; deferredUntil? }>
processLead(deps, leadId): Promise<{ outcome; reason?; deferredUntil? }>          // les 5 étapes d'un tenant (tests, évaluation)
sendComplementReminder(deps, leadId): Promise<{ sent; reason?; deferredUntil? }>
reevaluateAfterComplement(deps, leadId): Promise<{ outcome: "qualifie" | "a_completer" | "rejete" | "inchange"; reason?; deferredUntil? }>
findLeadsToReprocess({ db, now }, olderThanMinutes): Promise<string[]>
findComplementsToReevaluate({ db, now }, olderThanMinutes): Promise<{ leadId; complementReceivedAt }[]>
alertUnprocessedLeads(deps): Promise<{ alerted }>
recordProcessingFailure(deps, leadId | null, error): Promise<void>                 // ne lève jamais
isNonRetriable(error): boolean
```

Correspondance des événements émis avec `src/inngest/client.ts` : `lead_recu` → `leadReceived`, `complement_demande` → `complementRequested`, `lead_qualifie` → `leadQualified`. Les identifiants sont `lead-recu-<id>`, `complement-demande-<id>`, `lead-qualifie-<id>`.

## Câblage Inngest (`functions.ts`)

Coquilles fines : un `step.run` par fonction du cœur, sorties limitées aux identifiants et statuts. Les gestionnaires `handle…` reçoivent un `step` minimal (`src/inngest/steps.ts`) et leurs dépendances : `tests/inngest/functions.test.ts` les exécute avec un faux `step`. Les vraies dépendances sont construites à chaque exécution par `src/inngest/deps.ts` (rien n'est lu à l'import ; clé IA absente → erreur définitive claire, seule l'étape d'extraction échoue). Route : `src/app/api/inngest/route.ts`, liste : `src/inngest/functions.ts`.

| Fonction | Déclencheur | Étapes |
| --- | --- | --- |
| `collecte-meta-leadgen` | `collecte/meta.leadgen` | `enregistrer-lead-meta` (`ingestMetaLead`) puis, si la demande est nouvelle, `leadReceived` (id `lead-recu-<id>`) |
| `collecte-traiter-lead` | `collecte/lead.recu`, une exécution à la fois par demande | `controle`, `geocodage`, `extraction`, `geocodage-lieu-trouve` (si le formulaire n'avait pas de lieu), `decision` ; tant que `deferredUntil`, `sleepUntil` puis `decision-reprise-<n>` |
| `collecte-relance-complement` | `collecte/complement.demande`, annulée par `collecte/complement.recu` du même lead | `relance` : le cœur renvoie la date due (`trop_tot`), on attend, on rappelle ; une seule relance |
| `collecte-complement-recu` | `collecte/complement.recu` | `reevaluation` ; si l'accusé (ou le refus) est reporté, attente puis `decideAndApplyStep` (qui termine les effets sans rien refaire) |
| `collecte-surveillance` | toutes les 10 minutes | `findLeadsToReprocess(10)` → `lead-recu-<id>-reprise` ; `findComplementsToReevaluate(10)` → `complement-recu-<id>-reprise-<date>` ; `alertUnprocessedLeads` |
| `validation-traiter-decision` (`src/inngest/validation.ts`) | `validation/decision` | `traiter-decision` (`processApprovalDecision`) |

- **Émission depuis le cœur** : `deps.emit` appelle `inngest.send` à l'intérieur de l'étape (une étape ne peut pas contenir `step.sendEvent`). L'ordre du cœur est conservé (base, événement, marqueur) ; un rejeu renvoie le même identifiant, qu'Inngest dédoublonne.
- **Attentes** : boucle bornée à 20 attentes (`MAX_DEFERRALS`).
- **Échecs** : une erreur pour laquelle `isNonRetriable` est vrai devient `NonRetriableError` (message masqué) ; `onFailure` → `recordProcessingFailure` (ligne rouge, historique, Telegram). Pour la file « À valider » : Sentry et Telegram avec le lien `/a-valider`.
- **Filet de sécurité des compléments** : une demande « à compléter » dont le complément est reçu depuis plus de 10 minutes sans trace de réévaluation (changement de statut, ou `complement_incomplet` portant `complement:<date>`) est renvoyée une fois (marqueur `retraitement` / `reprise_complement:<date>`).

## Messages au client

Uniquement par modèles (`lib/messaging`) : mention « Assistant automatique de … », opposition, consentement, file « À valider » si le modèle n'est pas pré-approuvé, simulation. Clés d'idempotence : `accuse:<id>`, `complement:<id>`, `relance-complement:<id>`, `refus-hors-zone:<id>`. Une première réponse envoyée moins de 15 minutes après la réception ignore la plage horaire des SMS ; tout envoi plus tardif la respecte (repli sur l'email s'il existe, sinon report au matin). Une seule demande de complément et une seule relance par demande.

## Tests et évaluation

- `decide.test.ts`, `units.test.ts` : décision, minimisation, fusion, géocodage, variables.
- `tests/collecte/acceptance.test.ts` : les 20 cas du cahier des charges sur l'enchaînement réel (faux modèle).
- `tests/collecte/injection.test.ts` : injection de consignes.
- `tests/collecte/pipeline.test.ts` : idempotence, doublons, consentement, validation, simulation, coupe-circuit, relance, plage horaire, complément, échecs, filet de sécurité.
- `pnpm eval:collecte` : les mêmes cas sur le vrai modèle (clé `ANTHROPIC_API_KEY`) ; `--geocodage-reel` pour la BAN ; `--faux-modele` pour vérifier le script hors ligne.

Toute modification du prompt change `PROMPT_VERSION` (`prompt.ts`) et se rejoue avec `pnpm eval:collecte`.
