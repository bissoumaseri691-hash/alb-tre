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
alertUnprocessedLeads(deps): Promise<{ alerted }>
recordProcessingFailure(deps, leadId | null, error): Promise<void>                 // ne lève jamais
isNonRetriable(error): boolean
```

Correspondance des événements émis avec `src/inngest/client.ts` : `lead_recu` → `leadReceived`, `complement_demande` → `complementRequested`, `lead_qualifie` → `leadQualified`. Les identifiants sont `lead-recu-<id>`, `complement-demande-<id>`, `lead-qualifie-<id>`.

## Câblage Inngest attendu (étape 3)

- **Webhook Meta** (`collecte/meta.leadgen`) : `step.run("ingest", ingestMetaLead)` puis, si `created`, envoi de `leadReceived` (id `lead-recu-<leadId>`).
- **Lead reçu** (`collecte/lead.recu`, concurrence par `leadId`) : `step.run` pour chaque étape de `processLead` (contrôle, géocodage, extraction, second géocodage si le premier a rendu `absent`, décision). Tant que `decideAndApplyStep` renvoie `deferredUntil`, `step.sleepUntil(deferredUntil)` puis rappeler `decideAndApplyStep`.
- **Complément demandé** (`collecte/complement.demande`) : appeler `sendComplementReminder` ; tant qu'il renvoie `deferredUntil`, attendre puis rappeler. Annuler (`cancelOn`) sur `collecte/complement.recu` du même lead.
- **Complément reçu** (`collecte/complement.recu`) : `reevaluateAfterComplement`, avec la même boucle d'attente sur `deferredUntil`.
- **Tâche planifiée** (toutes les 5 à 10 minutes) : `findLeadsToReprocess(deps, 10)` puis `leadReceived` avec un id de reprise unique pour chaque demande ; `alertUnprocessedLeads(deps)`.
- **Échecs** : `onFailure` → `recordProcessingFailure(deps, leadId, error)` ; une erreur pour laquelle `isNonRetriable` est vrai est relancée en `NonRetriableError`.

## Messages au client

Uniquement par modèles (`lib/messaging`) : mention « Assistant automatique de … », opposition, consentement, file « À valider » si le modèle n'est pas pré-approuvé, simulation. Clés d'idempotence : `accuse:<id>`, `complement:<id>`, `relance-complement:<id>`, `refus-hors-zone:<id>`. Une première réponse envoyée moins de 15 minutes après la réception ignore la plage horaire des SMS ; tout envoi plus tardif la respecte (repli sur l'email s'il existe, sinon report au matin). Une seule demande de complément et une seule relance par demande.

## Tests et évaluation

- `decide.test.ts`, `units.test.ts` : décision, minimisation, fusion, géocodage, variables.
- `tests/collecte/acceptance.test.ts` : les 20 cas du cahier des charges sur l'enchaînement réel (faux modèle).
- `tests/collecte/injection.test.ts` : injection de consignes.
- `tests/collecte/pipeline.test.ts` : idempotence, doublons, consentement, validation, simulation, coupe-circuit, relance, plage horaire, complément, échecs, filet de sécurité.
- `pnpm eval:collecte` : les mêmes cas sur le vrai modèle (clé `ANTHROPIC_API_KEY`) ; `--geocodage-reel` pour la BAN ; `--faux-modele` pour vérifier le script hors ligne.

Toute modification du prompt change `PROMPT_VERSION` (`prompt.ts`) et se rejoue avec `pnpm eval:collecte`.
