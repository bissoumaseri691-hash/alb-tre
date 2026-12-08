/**
 * Script d'appel des demandes de devis de vitres (« Mode appel » de la fiche d'une demande).
 *
 * Écrit pour les assistantes à distance : elles parlent au nom de l'équipe (« nous »), ne
 * promettent ni « la même personne » ni un horaire qui n'est pas noté dans l'agenda, et
 * n'annoncent que le prix calculé par la grille tarifaire. Les textes entre accolades sont
 * remplacés par les données de la demande et des réglages ; un passage `[[si:cle]]…[[/si]]`
 * n'est gardé que si la donnée existe (`[[sinon:cle]]` : si elle manque ; pas d'imbrication).
 * Aucun montant, aucun nom de société n'est écrit ici.
 * Textes à relire par le dirigeant.
 */

export type CallScriptVars = Record<string, string | null | undefined>;

/** Remplace `{cle}` et garde les passages `[[si:cle]]…[[/si]]` dont la donnée existe. */
export function fillScript(template: string, vars: CallScriptVars): string {
  const has = (key: string) => (vars[key] ?? "").trim() !== "";
  return template
    .replace(/\[\[si:(\w+)\]\]([\s\S]*?)\[\[\/si\]\]/g, (_, key: string, inner: string) => (has(key) ? inner : ""))
    .replace(/\[\[sinon:(\w+)\]\]([\s\S]*?)\[\[\/sinon\]\]/g, (_, key: string, inner: string) => (has(key) ? "" : inner))
    .replace(/\{(\w+)\}/g, (whole: string, key: string) => (has(key) ? (vars[key] as string).trim() : whole))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ ([,.])/g, "$1")
    .trim();
}

export type CallStepId = "accroche" | "vitres" | "prix" | "creneau" | "cloture";

export const CALL_STEPS: ReadonlyArray<{ id: CallStepId; title: string; time: string; goal: string }> = [
  { id: "accroche", title: "Accroche", time: "0:00 – 0:20", goal: "Dire qui vous êtes et obtenir deux minutes." },
  { id: "vitres", title: "Les vitres", time: "0:20 – 0:55", goal: "Vérifier ce qui fixe le prix." },
  { id: "prix", title: "Le prix", time: "0:55 – 1:25", goal: "Annoncer le forfait calculé, sans négocier." },
  { id: "creneau", title: "Le créneau", time: "1:25 – 1:50", goal: "Proposer deux créneaux précis et en noter un." },
  { id: "cloture", title: "Conclure", time: "1:50 – 2:00", goal: "Récapituler, remercier, noter l'appel." },
];

export const CALL_SCRIPT = {
  accroche: {
    say: "Bonjour[[si:client]], je suis bien avec {client} ?[[/si]][[sinon:client]] ![[/sinon]] C'est {assistant} {deSociete}. Vous nous avez fait une demande de devis pour vos vitres[[si:commune]] à {commune}[[/si]] : je vous appelle pour faire le point en deux minutes. Vous avez un petit moment ?",
    ifBusy: "Bien sûr, je ne vous dérange pas plus longtemps. À quel moment puis-je vous rappeler aujourd'hui ou demain ?",
    voicemail:
      "Bonjour, [[si:client]]ce message est pour {client}. [[/si]]C'est {assistant} {deSociete}, au sujet de votre demande de devis pour vos vitres. Je vous rappelle un peu plus tard[[si:telephoneSociete]] ; vous pouvez aussi nous joindre au {telephoneSociete}[[/si]]. Bonne journée !",
    tips: ["Souriez et parlez lentement : la personne doit comprendre tout de suite qui appelle et pourquoi.", "Pas le bon moment ? Notez un rappel dans l'agenda (étape « Le créneau », type « Rappel téléphonique »)."],
  },
  vitres: {
    intro: "Parfait. Pour vous annoncer un prix juste, je vérifie quelques points avec vous.",
    questions: [
      { id: "lieu", ask: "C'est bien pour {lieu}, intérieur et extérieur ?", fields: ["Lieu", "Côtés"] },
      { id: "nombre", ask: "Vous comptez à peu près combien de fenêtres, de portes-fenêtres et de grandes baies vitrées ?", fields: ["Fenêtres", "Portes-fenêtres", "Baies vitrées", "Fenêtres de toit", "Vitrines", "Portes vitrées", "Entrées (halls)"] },
      { id: "acces", ask: "Il y a un étage, des petits carreaux ou une véranda à prévoir ?", fields: ["Hauteur", "À prévoir aussi"] },
      { id: "etat", ask: "Elles ont été lavées il y a moins de six mois, ou cela fait un moment ?", fields: ["Dernier nettoyage"] },
      { id: "rythme", ask: "Vous pensez à un passage unique, ou à un entretien régulier ?", fields: ["Fréquence"] },
    ],
    tips: ["Une réponse ne correspond pas à la fiche ? Corrigez la fiche, puis rechargez cette page : le prix se recalcule.", "La personne hésite sur le nombre de vitres ? Passez par les photos (étape suivante)."],
  },
  prix: {
    say: "Très bien, c'est clair. D'après ce que vous me décrivez, nous sommes sur un forfait de {prix}[[si:prixSansOffre]], au lieu de {prixSansOffre}, grâce à notre offre de bienvenue sur la première intervention[[/si]], produits et matériel compris[[si:sansTva]], sans TVA à ajouter[[/si]].[[si:prixSuivants]] Les passages suivants seront à {prixSuivants}.[[/si]][[si:garantie]] Et vous avez notre garantie zéro trace : si une trace subsiste après notre passage, nous repassons gratuitement.[[/si]] Vous recevrez le devis par écrit.",
    photos:
      "Pour ne pas vous annoncer un prix au hasard, le plus simple est de nous envoyer deux ou trois photos de vos vitres : une vue d'ensemble et une fenêtre de près. Nous vous confirmons le prix exact dès réception.",
    /** Proposée quand la personne demande un passage unique (ou n'a rien précisé) et que la grille donne une remise. */
    regular:
      "Beaucoup de nos clients choisissent la formule {formule} : {formuleRythme}, avec {formuleRemise} de remise {porteeRemise}. Vos vitres restent nettes toute l'année. Souhaitez-vous que je vous l'indique sur le devis ?",
    visit: "Pour ce type de chantier, nous préférons passer voir sur place avant de vous donner un prix : c'est gratuit et sans engagement. Je vous propose un créneau de visite.",
    tips: ["N'annoncez que ce prix : il sort de la grille tarifaire. Aucune remise en dehors de celles affichées ici.", "Annoncez le prix, puis taisez-vous : laissez la personne réagir."],
  },
  creneau: {
    say: "Nous regroupons nos passages par secteur[[si:commune]] : nous serons du côté de {commune}[[/si]][[si:creneaux]] {creneaux}[[/si]][[sinon:creneaux]] dans les prochains jours[[/sinon]]. Qu'est-ce qui vous arrange le mieux ?",
    tips: ["Proposez toujours deux créneaux précis, jamais « quand êtes-vous disponible ? ».", "Ne promettez que ce que vous notez dans l'agenda, à l'instant.", "Ne dites jamais qui viendra : l'équipe s'organise selon les tournées."],
  },
  cloture: {
    say: "Parfait[[si:rendezVous]], je note {rendezVous}[[/si]]. Vous recevez le récapitulatif par écrit. Merci beaucoup, très bonne journée !",
    tips: ["Notez l'appel tout de suite : dans deux heures, les détails seront oubliés.", "Sans rendez-vous : dites quand vous rappelez, et notez ce rappel dans l'agenda."],
  },
} as const;

/** Objections fréquentes : une réponse courte, à dire calmement. `needs` : affichée seulement si la donnée existe. */
export const CALL_OBJECTIONS: ReadonlyArray<{ question: string; answer: string; needs?: string }> = [
  {
    question: "« Pourquoi {minimum} au minimum ? »",
    needs: "minimum",
    answer: "Le forfait couvre le déplacement, l'installation du matériel professionnel et les produits[[si:garantie]], avec notre garantie zéro trace[[/si]]. Il n'y a aucun frais caché sur la facture.",
  },
  {
    question: "« C'est trop cher. »",
    answer: "Je comprends. Le prix comprend le déplacement, le matériel, les produits et un contrôle de chaque vitre avant de partir.[[si:remiseReguliere]] Avec un passage régulier, vous avez jusqu'à {remiseReguliere} de remise {porteeRemise}.[[/si]]",
  },
  {
    question: "« Je réfléchis, je compare les devis. »",
    answer: "Bien sûr, aucun souci. Vous recevez le devis par écrit pour l'avoir sous les yeux. Souhaitez-vous que je vous garde quand même un créneau ? Il reste modifiable.",
  },
  {
    question: "« Je ne suis pas là en journée. »",
    needs: "weekend",
    answer: "Aucun problème : nous pouvons intervenir le week-end, sur demande. Je regarde avec vous un créneau le samedi.",
  },
  {
    question: "« Vous êtes assurés ? »",
    needs: "assurance",
    answer: "Oui, l'entreprise est assurée en responsabilité civile professionnelle.",
  },
  {
    question: "« Et s'il pleut ? »",
    answer: "Une pluie fine ne gêne pas le lavage. En cas de forte pluie ou de vent, nous vous prévenons et nous reportons le passage, sans frais.",
  },
  {
    question: "« Y a-t-il un crédit d'impôt ? »",
    answer: "[[si:creditImpot]]Oui : pour un particulier, 50 % de crédit d'impôt au titre des services à la personne, dans la limite des plafonds en vigueur.[[/si]][[sinon:creditImpot]]Pas pour le moment : le prix annoncé est le prix final.[[/sinon]]",
  },
];

/** Repères à garder sous les yeux pendant tout l'appel. */
export const CALL_REMINDERS: readonly string[] = [
  "Rappeler dans l'heure qui suit la demande : au-delà, la personne a oublié.",
  "Un appel dure deux minutes. Une question à la fois.",
  "Le prix vient de la grille : jamais de remise improvisée.",
  "Deux créneaux précis, puis on note le rendez-vous dans l'agenda.",
  "Chaque appel finit par une note sur la fiche.",
];

/**
 * Messages à copier après l'appel (envoyés à la main, depuis le téléphone de l'entreprise).
 * Par SMS ; par WhatsApp seulement si la personne nous y a écrit en premier (son accord porte
 * sur le téléphone, le SMS et l'email).
 */
export const CALL_MESSAGES: ReadonlyArray<{ id: string; title: string; when: string; text: string }> = [
  {
    id: "sans_reponse",
    title: "Pas de réponse",
    when: "Après un appel resté sans réponse.",
    text: "Bonjour {prenom}, c'est {assistant} {deSociete}, suite à votre demande de devis pour vos vitres[[si:commune]] à {commune}[[/si]]. J'ai essayé de vous joindre : à quel moment puis-je vous rappeler ? Pour gagner du temps, vous pouvez aussi nous envoyer 2 ou 3 photos de vos vitres. Bonne journée, {assistant} · {societe}",
  },
  {
    id: "photos",
    title: "Demande de photos",
    when: "Quand le prix n'a pas pu être annoncé.",
    text: "Bonjour {prenom}, merci pour notre échange. Pour vous confirmer le prix exact, il nous faut 2 ou 3 photos de vos vitres : une vue d'ensemble et une fenêtre de près. Nous revenons vers vous dès réception. {assistant} · {societe}",
  },
  {
    id: "confirmation",
    title: "Confirmation du rendez-vous",
    when: "Juste après avoir noté le rendez-vous.",
    text: "Bonjour {prenom}, merci pour notre échange.[[si:rendezVous]] Comme convenu, nous passons {rendezVous}.[[/si]][[si:prixMention]] Forfait : {prixMention}.[[/si]] Vous recevez le devis par écrit. Pour toute question, répondez à ce message. {assistant} · {societe}",
  },
];
