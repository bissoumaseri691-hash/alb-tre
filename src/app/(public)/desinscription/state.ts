/** État du formulaire de désinscription (partagé entre l'action serveur et le formulaire client). */
export type UnsubscribeState =
  | { status: "idle" }
  | { status: "ok"; kind: "email" | "phone"; masked: string }
  | { status: "erreur"; message: string };

export const INITIAL_UNSUBSCRIBE_STATE: UnsubscribeState = { status: "idle" };

export const UNSUBSCRIBE_MESSAGES = {
  invalidLink:
    "Ce lien de désinscription n'est plus valide. Vous pouvez nous écrire ou nous appeler : nous enregistrerons votre demande.",
  technical: "Votre demande n'a pas pu être enregistrée pour le moment. Merci de réessayer dans quelques instants.",
} as const;
