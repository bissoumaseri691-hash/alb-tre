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
  { id: "vitres", title: "La demande", time: "0:20 – 0:45", goal: "La relire en une phrase et la faire confirmer. Ne demander que ce qui manque." },
  { id: "prix", title: "Le prix", time: "0:45 – 1:15", goal: "Annoncer le forfait calculé, sans négocier." },
  { id: "creneau", title: "Le créneau", time: "1:15 – 1:50", goal: "Proposer deux créneaux précis et en noter un." },
  { id: "cloture", title: "Conclure", time: "1:50 – 2:00", goal: "Récapituler, remercier, noter l'appel." },
];

export const CALL_SCRIPT = {
  accroche: {
    say: "Bonjour[[si:client]], je suis bien avec {client} ?[[/si]][[sinon:client]] ![[/sinon]] C'est {assistant} {deSociete}. Vous nous avez demandé un devis pour vos vitres[[si:commune]] à {commune}[[/si]] : je vous appelle pour confirmer votre demande et vous donner le prix. Vous avez deux minutes ?",
    ifBusy: "Pas de souci, je ne vous dérange pas plus longtemps. Je vous rappelle plutôt en fin de journée, ou demain matin ?",
    voicemail:
      "Bonjour, [[si:client]]ce message est pour {client}. [[/si]]C'est {assistant} {deSociete}, je vous appelle pour confirmer votre demande de devis pour vos vitres et vous donner le prix. Je réessaie un peu plus tard[[si:telephoneSociete]]. Vous pouvez aussi nous rappeler au {telephoneSociete}[[/si]]. Bonne journée !",
    tips: ["Souriez, parlez lentement. La personne doit comprendre tout de suite qui appelle et pourquoi.", "Elle n'a pas le temps ? Notez un rappel dans l'agenda (étape « Le créneau », type « Rappel téléphonique »)."],
  },
  vitres: {
    /** La personne a rempli un formulaire détaillé : on le lui relit, on ne le refait pas. */
    confirm: "Parfait. J'ai votre demande sous les yeux : {recapitulatif}. C'est bien ça ?",
    /** Avant les questions, quand il manque quelque chose dans la demande. */
    missingIntro: "Et pour vous donner le bon prix :",
    /** Demande sans aucun détail (formulaire court). */
    intro: "Parfait. Je vous pose deux ou trois questions rapides, pour vous donner un prix juste.",
    /** Posées seulement si la demande ne donne pas la réponse (`windowRecap`). */
    questions: [
      { id: "nombre", ask: "Vous avez à peu près combien de fenêtres ? Et des portes-fenêtres, des baies vitrées ?" },
      { id: "detail", ask: "Parmi ces vitres, il y a des baies vitrées ou des portes-fenêtres ?" },
      { id: "cotes", ask: "C'est à laver à l'intérieur et à l'extérieur ?" },
      { id: "hauteur", ask: "Il y a des vitres à l'étage ?" },
      { id: "veranda", ask: "Pour la véranda, le toit est à laver aussi ?" },
      { id: "etat", ask: "Elles ont été lavées il y a moins de six mois, ou ça fait plus longtemps ?" },
      { id: "rythme", ask: "Vous voulez un seul passage, ou un entretien régulier ?" },
    ],
    tips: [
      "Ne refaites pas le formulaire : lisez le résumé d'un ton naturel, puis laissez la personne confirmer.",
      "Elle corrige quelque chose ? Corrigez la fiche puis rechargez la page, le prix se recalcule.",
      "Elle ne sait pas compter ses vitres ? Demandez-lui des photos (étape suivante).",
    ],
  },
  prix: {
    say: "D'accord, merci. Pour ce que vous me décrivez, nous sommes sur un forfait de {prix}[[si:prixSansOffre]], au lieu de {prixSansOffre}, grâce à notre offre de bienvenue sur la première intervention[[/si]], produits et matériel compris[[si:sansTva]], sans TVA à ajouter[[/si]].[[si:resteACharge]] Comme c'est pour votre logement, l'État vous en rend la moitié en crédit d'impôt : il vous reste {resteACharge} à votre charge.[[/si]][[si:resteAvance]] Et avec l'avance immédiate de l'Urssaf, vous ne réglez que cette moitié : l'autre est payée pour vous.[[/si]][[si:prixSuivants]] Les passages suivants seront à {prixSuivants}.[[/si]][[si:garantie]] Vous avez aussi notre garantie zéro trace : s'il reste une trace après notre passage, nous revenons gratuitement.[[/si]] Vous recevrez le devis par écrit.",
    photos:
      "Pour ne pas vous donner un prix au hasard, le plus simple est de nous envoyer deux ou trois photos : une vue d'ensemble et une fenêtre de près. Nous vous confirmons le prix dès que nous les avons.",
    /** Proposée quand la personne demande un passage unique (ou n'a rien précisé) et que la grille donne une remise. */
    regular:
      "Beaucoup de clients prennent la formule {formule}, {formuleRythme}. Vous avez {formuleRemise} de remise {porteeRemise}, et vos vitres restent propres toute l'année. Je vous la note sur le devis ?",
    visit: "Pour ce genre de chantier, nous préférons passer voir avant de donner un prix. C'est gratuit et sans engagement. Je vous propose un créneau ?",
    tips: [
      "N'annoncez que ce prix, il vient de la grille. Pas de remise en dehors de celles affichées ici.",
      "Toujours le prix complet d'abord, puis le crédit d'impôt. Jamais le reste à charge tout seul.",
      "Le crédit d'impôt ne vaut que pour le logement où la personne vit (principal ou secondaire). Logement mis en location, fin de chantier ou professionnel : pas de crédit d'impôt, corrigez la fiche.",
      "Dites le prix, puis laissez un silence. La personne réagit d'elle-même.",
    ],
  },
  creneau: {
    say: "Nous regroupons nos passages par secteur[[si:commune]], et nous serons du côté de {commune}[[/si]][[si:creneaux]] {creneaux}[[/si]][[sinon:creneaux]] dans les prochains jours[[/sinon]]. Qu'est-ce qui vous arrange le mieux ?",
    tips: ["Proposez toujours deux créneaux précis, jamais « quand êtes-vous disponible ? ».", "Ne promettez que ce que vous notez dans l'agenda, à l'instant.", "Ne dites jamais qui viendra : l'équipe s'organise selon les tournées."],
  },
  cloture: {
    say: "Parfait[[si:rendezVous]], je note {rendezVous}[[/si]]. Vous recevez le récapitulatif par écrit. Merci beaucoup, très bonne journée !",
    tips: ["Notez l'appel tout de suite. Dans deux heures, vous aurez oublié les détails.", "Pas de rendez-vous ? Dites quand vous rappelez, et notez ce rappel dans l'agenda."],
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
    answer: "Je comprends. Le prix comprend le déplacement, le matériel, les produits et un contrôle de chaque vitre avant de partir.[[si:resteACharge]] Et avec le crédit d'impôt, il ne vous reste que {resteACharge} à charge.[[/si]][[si:remiseReguliere]] Avec un passage régulier, vous avez jusqu'à {remiseReguliere} de remise {porteeRemise}.[[/si]]",
  },
  {
    question: "« Je réfléchis, je compare les devis. »",
    answer: "Bien sûr, aucun souci. Vous recevez le devis par écrit pour l'avoir sous les yeux. Pour comparer, regardez si le déplacement et les produits sont compris[[si:creditImpot]], et si la facture ouvre droit au crédit d'impôt[[/si]]. Je vous garde quand même un créneau ? Il reste modifiable.",
  },
  {
    question: "« Y a-t-il un crédit d'impôt ? »",
    answer: "[[si:creditImpot]]Oui. Laver les vitres du logement où vous vivez est un service à la personne : l'État vous rend la moitié de ce que vous payez, que vous soyez imposable ou non.[[/si]][[si:cooperative]] La facture vient de la coopérative {cooperative}, dont nous sommes membres : c'est elle qui est déclarée.[[/si]][[si:avanceImmediate]] Avec l'avance immédiate de l'Urssaf, gratuite, vous ne réglez que votre moitié : l'autre est payée pour vous.[[/si]][[si:creditImpot]] Seule condition de votre côté : ne pas régler en espèces.[[/si]][[sinon:creditImpot]]Pas pour le moment : le prix annoncé est le prix final.[[/sinon]]",
  },
  {
    question: "« Comment on règle ? »",
    needs: "creditImpot",
    answer: "[[si:cooperative]]La facture vous est envoyée par la coopérative {cooperative}. [[/si]]Le règlement se fait par virement, carte bancaire, chèque ou CESU, jamais en espèces : elles ne comptent pas pour le crédit d'impôt.[[si:avanceImmediate]] Avec l'avance immédiate, c'est l'Urssaf qui prélève votre moitié, après votre accord par email.[[/si]]",
  },
  {
    question: "« Vous lavez aussi le toit de la véranda ? »",
    answer: "Oui, quand on peut l'atteindre sans risque : nous le lavons à la perche, depuis le sol ou une échelle, sans jamais monter dessus. Le prix dépend de sa taille. Je vous envoie un message juste après l'appel : répondez-y avec deux photos du toit, et nous vous confirmons le prix.",
  },
  {
    question: "« Les cadres sont compris ? »",
    answer: "Oui, nous essuyons les cadres et les rebords à chaque passage. Seuls des rails ou des encadrements très encrassés, qu'il faut vraiment récurer, comptent en plus, et c'est indiqué sur le devis.",
  },
  {
    question: "« Je ne suis pas là en journée. »",
    needs: "weekend",
    answer: "Aucun problème : nous intervenons aussi le samedi et le dimanche. Je regarde avec vous un créneau le week-end.",
  },
  {
    question: "« Vous êtes assurés ? »",
    needs: "assurance",
    answer: "Oui, l'entreprise est assurée en responsabilité civile professionnelle.",
  },
  {
    question: "« Et s'il pleut ? »",
    answer: "Une pluie fine ne gêne pas le lavage. En cas de forte pluie ou de vent, nous vous prévenons et convenons ensemble d'un report, sans frais.",
  },
];

/** Repères à garder sous les yeux pendant tout l'appel. */
export const CALL_REMINDERS: readonly string[] = [
  "Rappeler dans l'heure qui suit la demande. Après, la personne a oublié.",
  "Un appel dure deux minutes. On confirme la demande, on ne la refait pas.",
  "Le prix vient de la grille. Jamais de remise improvisée.",
  "Le prix complet d'abord, puis ce qui reste à charge après le crédit d'impôt.",
  "Deux créneaux précis, puis on note le rendez-vous dans l'agenda.",
  "Chaque appel se termine par une note sur la fiche.",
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
    text: "Bonjour {prenom}, c'est {assistant} {deSociete}. J'ai essayé de vous joindre pour confirmer votre demande de devis pour vos vitres[[si:commune]] à {commune}[[/si]] et vous donner le prix. Quand puis-je vous rappeler ? Bonne journée, {assistant} ({societe})",
  },
  {
    id: "photos",
    title: "Demande de photos",
    when: "Quand le prix n'a pas pu être annoncé.",
    text: "Bonjour {prenom}, merci pour notre échange. Pour vous confirmer le prix, il nous faut 2 ou 3 photos de vos vitres : une vue d'ensemble et une fenêtre de près. Nous vous répondons dès que nous les avons. {assistant} ({societe})",
  },
  {
    id: "confirmation",
    title: "Confirmation du rendez-vous",
    when: "Juste après avoir noté le rendez-vous.",
    text: "Bonjour {prenom}, merci pour notre échange.[[si:rendezVous]] Comme convenu, nous passons {rendezVous}.[[/si]][[si:prixMention]] Forfait : {prixMention}.[[/si]][[si:resteACharge]] Après le crédit d'impôt, il vous reste {resteACharge} à charge.[[/si]] Vous recevez le devis par écrit. Une question ? Répondez simplement à ce message. {assistant} ({societe})",
  },
];
