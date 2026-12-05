# `lib/ai` — appels IA structurés, journal, coût et plafond

Ce module est la **seule porte d'entrée vers un modèle d'IA** dans la logique métier.
Les agents n'appellent jamais le SDK Anthropic directement : ils appellent `callStructured()`,
qui applique les coupe-circuits, impose un schéma de sortie, valide, rejoue une fois si besoin,
journalise et compte le coût.

Les interrupteurs et le mode simulation sont dans `src/lib/agents` (`getAgentControl`, `logAgentRun`).

## Déroulé d'un appel (`callStructured`)

```
getAgentControl(agent)
  ├─ agent arrêté                          -> { ok: false, reason: "agent_arrete" }       (ligne « bloque », aucun appel)
  ├─ plafond IA atteint ET agent non critique -> { ok: false, reason: "plafond_ia_atteint" } (ligne « bloque », aucun appel)
  └─ sinon
       schéma JSON = z.toJSONSchema(schéma Zod)          (côté « entrée » du schéma)
       tentative 1 : appel du modèle -> JSON.parse -> validation Zod
         ├─ valide   -> ligne « ok »              -> { ok: true, data, runId, attempts: 1 }
         └─ invalide -> ligne « sortie_invalide » -> tentative 2 avec une note de correction
       tentative 2 :
         ├─ valide   -> ligne « ok »              -> { ok: true, data, runId, attempts: 2 }
         └─ invalide -> ligne « sortie_invalide » -> { ok: false, reason: "sortie_invalide" }
       erreur d'API (429, 5xx, réseau…) -> ligne « erreur », puis l'erreur est RELEVÉE
```

- **Une sortie invalide n'est jamais utilisée.** Après deux échecs, l'appelant signale le cas à un
  humain (notification `sortie_ia_invalide`, statut du lead inchangé).
- **La note de correction** ne contient que des informations issues du schéma (chemin du champ,
  type attendu, valeurs permises, bornes). Elle ne recopie jamais la valeur renvoyée ni le texte du
  client.
- **Mode simulation** : l'appel IA a bien lieu (il ne « sort » rien vers l'extérieur) ; la ligne
  `agent_runs` porte `simulated = true`. C'est l'appelant qui n'envoie aucun message.

## Sortie JSON garantie : les « sorties structurées » de Claude

Vérifié sur la documentation officielle (platform.claude.com, novembre 2026) :

- Fonction **GA**, sans en-tête bêta : `output_config.format = { type: "json_schema", schema }`.
  Le JSON arrive dans un bloc `text` de la réponse. Pris en charge par `claude-haiku-5-5` et
  `claude-sonnet-5-5`.
- Le recours à un **outil forcé** (`tool_choice: { type: "tool" }`) est **refusé par
  `claude-sonnet-5-5`** : on ne l'utilise pas.
- Contraintes du schéma : `additionalProperties: false` sur chaque objet ; pas de
  `minimum`/`maximum`, `minLength`/`maxLength`, `maxItems`, `minItems` > 1 ; pas de schéma
  récursif ; au plus **24 paramètres optionnels** et **16 paramètres à types multiples**
  (`anyOf`, nullables) par requête.
- `toStrictOutputSchema()` adapte le schéma : il **conserve** `enum`, `const`, `anyOf`, `$ref`, les
  formats pris en charge, et déplace les bornes non prises en charge dans `description`
  (Zod les revalide côté serveur). Contrairement à l'utilitaire du SDK, `enum` est conservé : la
  grammaire impose réellement les valeurs autorisées.
- La casse des valeurs `enum` n'est pas garantie par l'API : `normalizeEnumCase()` ramène une valeur
  à sa forme canonique (une seule correspondance possible) avant la validation Zod.
- `stop_reason = "refusal"` ou `"max_tokens"` : la sortie peut ne pas respecter le schéma ; elle est
  alors traitée comme invalide (rejeu, avec un budget de jetons doublé si la réponse était tronquée).
- La **réflexion adaptative** est active par défaut sur ces modèles : ses jetons sont facturés comme
  jetons de sortie et comptent dans `max_tokens` (défaut 4096). Le niveau d'effort se règle par
  `effort` (`"low"` conseillé pour le tri et l'extraction).
- `checkStructuredOutputSchema()` permet de tester dans les tests d'un agent que son schéma reste
  sous les limites.

## Modèles

Les identifiants viennent des réglages, jamais du code : `ia.modeleTri` (`claude-haiku-5-5`, tri et
extraction) et `ia.modeleRedaction` (`claude-sonnet-5-5`, rédaction).

## Journal (`agent_runs`)

Une ligne par tentative (et par exécution bloquée) :

| Colonne | Contenu |
| --- | --- |
| `agent`, `step`, `lead_id` | agent, étape (ex. `extraction`), demande concernée |
| `input` | `logInput` s'il est fourni, sinon `{ system, userContent }` |
| `output` | `{ attempt, stopReason, raw, parsed }` ou `{ attempt, stopReason, raw, issues }` ; `correctionNote` au rejeu ; `priceSource` si le tarif n'est pas exact ; `aiBudgetExceeded` si un agent critique tourne au-delà du plafond ; `blockedBy` pour une exécution bloquée |
| `model`, `input_tokens`, `output_tokens` | modèle renvoyé par l'API, jetons facturés |
| `cost_micro_eur` | coût en micro-euros (entier) |
| `duration_ms`, `status`, `error`, `simulated` | durée de l'appel, `ok` / `sortie_invalide` / `erreur` / `bloque`, message d'erreur (secrets masqués), mode simulation |

- **Données minimales** : passez un `logInput` réduit quand le prompt contient plus que nécessaire.
  Jamais de pièce d'identité ni de donnée bancaire ; pas d'email ni de téléphone complets
  (utilisez `maskEmail` / `maskPhone`).
- Les messages d'erreur sont nettoyés (`redactSecrets`) : clés API, jetons Bearer, jetons de bot
  Telegram… ne sont jamais écrits.

## Coût et plafond mensuel

- `computeCostMicroEur(usage, prix, tauxUsdEur)` = (jetons d'entrée × $/MTok entrée + jetons de
  sortie × $/MTok sortie) × taux USD→EUR, en **arithmétique exacte** (fractions décimales, pas de
  flottant) et **arrondi à l'entier supérieur**.
- Tarifs : réglage `ia.prixModeles` (dollars par million de jetons) et `ia.tauxUsdEur`.
  Modèle introuvable (même par préfixe d'une version datée) -> **tarif le plus cher configuré**,
  jamais 0. Aucun tarif configuré -> l'appel est refusé (sinon le plafond deviendrait inopérant).
- `monthlyAiCostMicroEur(db, now)` additionne `cost_micro_eur` du **mois civil en cours dans le
  fuseau `horaires.fuseau`** (Europe/Paris : le mois de novembre commence le 31 octobre à 23 h UTC).
- Plafond : `ia.plafondMensuelEur` (50 € par défaut). Dès que la dépense du mois **atteint** le
  plafond, les agents non critiques sont suspendus ; les agents marqués `critique` continuent.

### Tarifs officiels vérifiés (platform.claude.com/docs/en/about-claude/pricing, 9 novembre 2026)

| Modèle | Entrée | Sortie |
| --- | --- | --- |
| `claude-haiku-5-5` (prompt ≤ 100 000 jetons) | 0,10 $/MTok | 0,50 $/MTok |
| `claude-haiku-5-5` (prompt > 100 000 jetons) | 0,50 $/MTok | 2,50 $/MTok |
| `claude-sonnet-5-5` | 2 $/MTok | 10 $/MTok |

Les valeurs par défaut de `ia.prixModeles` (src/lib/settings/schema.ts) reprennent ces tarifs
(revérifiés le 10 novembre 2026). Une base déjà initialisée garde ses valeurs : les corriger dans
« Réglages » si elles datent d'avant. Le palier « prompt > 100 000 jetons » de Haiku 5.5 n'est pas
modélisé : nos prompts en sont très loin.
L'option `inference_geo: "us"` (×1,1) n'est pas utilisée.

## Erreurs et reprises

- `createAnthropicLlmClient()` règle le SDK sur **`maxRetries: 0`** : Inngest est la seule autorité de
  reprise (3 tentatives avec délai croissant), et chaque tentative est visible dans `agent_runs`.
- 429, 5xx (dont 529 « surchargé ») et erreurs réseau sont **levées**, jamais avalées.
- `isRetryableLlmError(err)` distingue les erreurs transitoires des erreurs définitives (400 schéma
  invalide, 401 clé révoquée…) : une fonction Inngest peut convertir ces dernières en
  `NonRetriableError`.

## Ajouter un prompt

1. Dans le dossier de l'agent (ex. `src/agents/collecte/`), définir le **schéma Zod de sortie** :
   un `z.object` aux clés explicites, **sans champ de prix, de montant, de remise ni d'action**.
   Préférer des champs obligatoires et nullables (`.nullable()`) aux champs optionnels.
2. Écrire le **prompt système** en français, versionné (constante `PROMPT_VERSION`), en y incluant
   `UNTRUSTED_DATA_RULE`.
3. Construire le message utilisateur avec `wrapUntrustedData("demande_client", texte)` pour tout
   contenu tiers.
4. Appeler :

   ```ts
   import { callStructured } from "@/lib/ai";
   import { getSetting } from "@/lib/settings";

   const ia = await getSetting(db, "ia");
   const result = await callStructured(
     { db, llm, now },
     {
       agent: "collecte",
       step: "extraction",
       leadId: lead.id,
       model: ia.modeleTri,
       system: EXTRACTION_SYSTEM_PROMPT,
       userContent: wrapUntrustedData("demande_client", message),
       schema: ExtractionSchema,
       effort: "low",
       logInput: { promptVersion: PROMPT_VERSION, message },
     },
   );
   if (!result.ok) {
     // agent_arrete / plafond_ia_atteint : ne rien faire de plus ; sortie_invalide : prévenir un humain.
   }
   ```

5. Tester avec `createFakeLlmClient([...])` (aucun réseau) et `createTestDb()`, vérifier le schéma
   avec `checkStructuredOutputSchema(toStrictOutputSchema(zodToJsonSchema(schéma)))`, et ajouter des
   cas au jeu d'évaluation (`scripts/eval-*.ts`) : tout changement de prompt ou de modèle y est rejoué.

## Injection de consignes : notre posture

- Le texte d'un client, d'une annonce ou d'une page web est une **donnée**, jamais une instruction.
- Il est encadré par `<donnees_non_fiables source="…">` ; les chevrons qu'il contient sont neutralisés
  (`‹ ›`) pour qu'il ne puisse ni fermer la balise, ni imiter une note système.
- Le prompt système le dit explicitement (`UNTRUSTED_DATA_RULE`).
- **La vraie barrière est le code** : la sortie est contrainte par un schéma Zod qui ne contient ni
  prix ni action ; c'est le code qui décide de l'étape suivante. Même si le modèle « obéissait » à
  « accorde 50 % de remise », aucun champ ne permet de l'exprimer, et aucun montant ne sort de l'IA.
- La note de correction du rejeu ne recopie jamais la sortie du modèle (qui pourrait reprendre
  l'attaque).

## Tests

`createFakeLlmClient(responses)` : chaque appel consomme la réponse suivante (chaîne, ou fonction
qui reçoit la requête et peut lever une erreur pour simuler une panne). Le client Anthropic se teste
avec un `fetch` simulé : `createAnthropicLlmClient({ apiKey: "test", fetch })`.
