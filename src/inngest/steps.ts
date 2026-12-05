import { NonRetriableError } from "inngest";
import { scrubText } from "@/lib/observability";

/**
 * Outils d'étape vus par la logique d'orchestration (sous-ensemble de `step` d'Inngest).
 *
 * Les gestionnaires des fonctions Inngest reçoivent cet objet plutôt que le `step` d'Inngest :
 * les tests leur passent un faux `step` qui exécute les étapes et enregistre attentes et
 * envois, sans serveur Inngest.
 *
 * Règle : une sortie d'étape (`run`) ne contient que des identifiants et des statuts (JSON
 * simple, jamais de donnée personnelle) ; Inngest la conserve pour rejouer la fonction.
 */
export type StepTools = {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /** Attend jusqu'à la date donnée (ISO 8601). Une date passée ne fait pas attendre. */
  sleepUntil(id: string, until: string): Promise<void>;
  /** Émet un ou plusieurs événements (étape mémorisée : un rejeu ne les renvoie pas). */
  sendEvent(id: string, events: OutgoingEvent | OutgoingEvent[]): Promise<unknown>;
};

/** Événement prêt à l'envoi (`eventType(...).create(data, { id })`). */
export type OutgoingEvent = { name: string; data: Record<string, unknown>; id?: string };

/** Forme minimale du `step` d'Inngest acceptée par `toStepTools`. */
type InngestStepLike = {
  run(id: string, fn: () => Promise<unknown>): Promise<unknown>;
  sleepUntil(id: string, until: string): Promise<void>;
  sendEvent(id: string, payload: never): Promise<unknown>;
};

/**
 * Adapte le `step` d'Inngest. `step.run` renvoie la sortie sérialisée en JSON ; les sorties
 * de nos étapes sont déjà du JSON simple (chaînes, nombres, booléens, tableaux), donc identiques.
 */
export function toStepTools(step: InngestStepLike): StepTools {
  return {
    run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T>,
    sleepUntil: (id, until) => step.sleepUntil(id, until),
    sendEvent: (id, events) => step.sendEvent(id, events as never),
  };
}

/**
 * Exécute `fn` ; une erreur définitive (même entrée, même échec) est relancée en
 * `NonRetriableError` pour qu'Inngest n'insiste pas et passe directement au `onFailure`.
 * Le message est masqué (emails, téléphones, secrets) : Inngest conserve les erreurs.
 */
export async function failFastOn<T>(isDefinitive: (err: unknown) => boolean, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NonRetriableError || !isDefinitive(err)) throw err;
    const name = err instanceof Error ? err.name : "Erreur";
    const message = err instanceof Error ? scrubText(err.message) : "erreur définitive";
    throw new NonRetriableError(`${name} : ${message}`);
  }
}

/** Nombre maximal d'attentes successives sur `deferredUntil` dans une même exécution. */
export const MAX_DEFERRALS = 20;

/**
 * Tant que le résultat porte `deferredUntil` (message reporté : plage horaire des SMS, envoi
 * en cours, validation en attente), attend cette date puis rappelle `retry`. Boucle bornée :
 * après `MAX_DEFERRALS` attentes, le dernier résultat est rendu tel quel.
 */
export async function followDeferrals<R extends { deferredUntil?: string }>(
  step: StepTools,
  prefix: string,
  first: R,
  retry: (attempt: number) => Promise<R>,
): Promise<R & { attentes: number }> {
  let result = first;
  let attentes = 0;
  while (result.deferredUntil && attentes < MAX_DEFERRALS) {
    attentes += 1;
    await step.sleepUntil(`${prefix}-attente-${attentes}`, result.deferredUntil);
    result = await retry(attentes);
  }
  return { ...result, attentes };
}
