# Agent 2 — pré-devis

Quand une demande devient « qualifiée », l'agent calcule le pré-devis avec le moteur de prix, fait rédiger le descriptif et le message d'accompagnement, et met le tout dans la file « À valider » (SPEC « Agent 2 »).

Principe : **le prix sort du moteur (`lib/pricing`), jamais de l'IA.** L'IA reçoit les lignes et les totaux déjà formatés et ne fait que rédiger ; le schéma de sortie rejette tout texte qui cite un montant absent du moteur. **Rien ne part chez le client** : l'envoi viendra après la validation humaine (2c, 2d).

## Enchaînement (`devis-preparer`, déclenché par `collecte/lead.qualifie`)

1. **Contrôle** (`checkDevisControl`) : agent arrêté (ou plafond IA atteint pour un agent non critique ; l'agent 2 est critique par défaut) → la demande reste « qualifiée », événement `agent_bloque` (réf. `devis:<motif>`), propriétaires prévenus une fois.
2. **Calcul** (`prepareQuoteStep`) : `windowPricingInput` + `loadWindowGrid` + `loadPricingConfig` → `priceWindows`. Brouillon versionné dans `quotes` : lignes, totaux, montant calculé (`computed_ht_cents`), temps, personnes, « sous le coût », « visite nécessaire », et dans `inputs` tout ce qui a servi (entrée, grille utilisée, réglages, résultat complet). Un pré-devis en cours (brouillon ou à valider) est réutilisé ; une demande qui n'est plus « qualifiée » n'est pas touchée ; une prestation hors vitres → `devis_non_chiffre` (une personne fait le devis).
3. **Rédaction** (`writeQuoteTextStep`) : `ia.modeleRedaction`, effort faible. Entrée : le pré-devis seulement (ni nom, ni coordonnées, ni adresse, ni texte du client). Sortie : `{ descriptif, message }`, sans formule d'appel ni signature (ajoutées à l'envoi, avec la mention « Assistant automatique de … »). Contrôle des montants (`amounts.ts`) dans le schéma : montant étranger → rejeu avec note de correction, puis abandon (`devis_redaction_echec`) ; le devis part quand même en validation, sans texte. Visite nécessaire : aucun montant permis.
4. **Mise en validation** (`submitQuoteStep`) : devis `a_valider`, une entrée `approvals` (type `devis`, objet `quote`), demande `devis_a_valider` (auteur : agent `devis`), événement `devis_soumis`, Telegram (« Pré-devis à valider » ou « Visite à proposer » : prénom, prestation, montant, commune, lien). Si une personne a déplacé la demande entre-temps : brouillon gardé, `devis_non_soumis`.

Filet de sécurité `devis-surveillance` (toutes les 10 minutes) : demande « qualifiée » depuis 10 min à 24 h, sans aucun devis → renvoyée une fois (`retraitement`, réf. `devis` ; événement `lead-qualifie-<id>-reprise-devis`). Couvre un événement perdu et la qualification à la main.

Échec définitif : `recordDevisFailure` (ligne rouge dans Agents, `erreur_traitement`, Telegram).

## Idempotence

Un rejeu de n'importe quelle étape ne recalcule pas, ne rappelle pas l'IA, ne crée ni seconde validation (index unique partiel `approvals_pending_object_uq`), ni second événement (`data.ref`), ni seconde alerte. Testé dans `tests/devis/agent.test.ts`.

## Validation humaine (2c, `src/lib/quotes`, page `/devis/[id]`)

Propriétaire uniquement (`approvals:decide`, revérifié dans chaque action). Ouverte depuis « À valider », la carte « Devis » de la fiche et l'alerte Telegram.

- **Valider** : numéro continu (`D2026-0001`) attribué dans la transaction (réglage `numerotation`, ligne verrouillée : ni trou ni doublon, remise à 1 chaque année, refus si l'horloge est antérieure à la dernière année numérotée), `final_ht_cents` = montant calculé, entrée « À valider » tranchée, demande `devis_valide` et assignée à qui valide si personne ne l'était. Visite nécessaire : validée sans numéro ni montant.
- **Modifier puis valider** : lignes éditées (libellé, montant HT, retrait, ajout) ; totaux recalculés par le code (`lib/quotes/math.ts`) ; motif obligatoire au-delà de 10 % d'écart avec `computed_ht_cents` ; lignes du moteur gardées dans `inputs.resultat` (rapport des écarts).
- **Refuser** : motif obligatoire ; demande rendue « qualifiée » ; option « recalculer » : nouvel événement `lead-qualifie-<id>-recalcul-<devis>` → version 2 par l'agent.
- `decideApproval` refuse toujours le type `devis` : seule cette page décide.

## PDF et envoi (2d, `src/lib/quotes/{document,pdf,send}.ts`)

- **Contenu figé** à la validation (même transaction que le numéro) dans `quotes.inputs.document` : société (nom, forme, SIRET, RCS, adresse, contact, assurance RC pro), client et lieu d'intervention, objet, descriptif, lignes, HT, TVA ou mention de franchise, TTC, crédit d'impôt (seulement si le montant n'a pas été modifié), validité, conditions de paiement (réglage `devis.conditionsPaiement`). Changer ensuite la fiche Société ne change pas un devis numéroté. Champ vide : « [à compléter] » en rouge sur le PDF.
- **PDF** (`pdf-lib`, A4, Helvetica) toujours recalculé depuis ce contenu : téléchargement `/devis/[id]/pdf` (propriétaire, ou employé assigné), pièce jointe de l'email.
- **Envoi** (`sendQuoteToClient`, bouton « Envoyer au client » de `/devis/[id]`, pendant ou après l'appel) : refus si le devis n'est pas validé (critère de la SPEC, testé) ; modèle `devis_envoi` (email seulement) par lib/messaging (opposition, consentement, simulation, idempotence, mention d'assistant automatique) ; modèle non pré-approuvé : le clic vaut validation, enregistrée dans « À valider » au nom de la personne ; PDF joint à chaque essai (`attachmentsFor`), jamais stocké ; devis `envoye` après un envoi réel. Clé `devis:<id>:envoi` (puis `:2`… après une simulation ou un blocage).
