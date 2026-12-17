/**
 * Page « Nettoyage de véranda » (site au thème vitres, particuliers). Textes écrits pour le site,
 * sans reprise d'un concurrent. Aucun montant écrit ici : les prix viennent du moteur
 * (`publicPrices`), déjà formatés, et sont passés aux fonctions.
 *
 * Demande mesurée le 12 décembre 2026 (France, volumes mensuels Google estimés) : « nettoyage
 * véranda » 260, « nettoyage toit véranda » 170, « nettoyage véranda particulier » 170, « prix
 * nettoyage véranda » 70. Google propose aussi « Combien coûte le nettoyage des vitres d'une
 * véranda ? » et « Comment nettoyer les vitres d'une véranda ? » : la FAQ y répond.
 *
 * Le toit n'est pas compris dans le forfait d'appel : il a ses propres forfaits, selon la taille,
 * confirmés sur photos (décision du dirigeant, 17 décembre 2026). Promesse à valider par lui : le
 * toit est lavé à la perche, depuis le sol ou une échelle, sans monter dessus, quand l'accès le permet.
 */

import { WINDOW_VERANDA_M2 } from "@/lib/domain";
import { siteTheme } from "./site";

/** Adresse de la page. */
export const VERANDA_PATH = "/nettoyage-veranda";

/** Page publiée pour une société de vitres qui lave les vitres des particuliers (page, plan du site, pied de page). */
export function verandaPagePublished(offered: readonly string[]): boolean {
  return siteTheme(offered) === "vitres" && offered.includes("vitres");
}

/** Prix du forfait, tels que le moteur les donne (libellés « 198,00 € »). */
export type VerandaPriceFacts = {
  /** Prix facturé, TTC si une TVA s'applique. */
  price: string;
  /** Le même prix hors taxes ; null sans TVA (franchise). */
  priceHt: string | null;
  /** Reste à charge après le crédit d'impôt de 50 % ; null s'il n'est pas activé. */
  after: string | null;
  /** Forfaits avec le toit (libellé, prix) ; vide : toit sur devis, d'après photos. */
  roofs: Array<{ label: string; price: string }>;
};

export const VERANDA_PAGE = {
  shortName: "Vérandas",
  lead: "Vitres lavées à l'intérieur et à l'extérieur, et le toit si vous le voulez, quand on peut l'atteindre sans risque : votre véranda retrouve sa lumière, au forfait.",
  included: {
    title: "Ce que comprend le forfait véranda",
    items: [
      "Toutes les parois vitrées, côté intérieur et côté extérieur",
      "L'essuyage des cadres et des rebords",
      "Le pollen, les traces de pluie et la poussière collée sur les vitres",
      "Un devis écrit avant de venir, au prix du forfait",
    ],
    note: "Le toit est en option, avec son propre forfait : on le lave à la perche, depuis le sol ou une échelle, et deux photos suffisent à confirmer le prix. Personne ne marche sur le toit d'une véranda : il n'est pas fait pour ça. S'il est trop haut ou trop fragile pour être lavé sans risque, on vous le dit au moment du devis, avant de venir.",
  },
  price: {
    title: "Prix du nettoyage d'une véranda",
    points: [
      "Une véranda se lave au forfait : pas besoin de compter ses vitres une par une. Le prix dépend de sa taille et du toit, à laver ou non.",
      "Avec les fenêtres de la maison, tout se fait dans le même passage. Le forfait s'ajoute au prix de vos vitres et le devis détaille chaque ligne.",
      "Le prix exact est écrit sur votre devis, avant toute intervention.",
    ],
    /** Sans forfait public : chiffrage sur devis. */
    onQuote: "Votre véranda est chiffrée sur devis, d'après vos photos : la taille, la hauteur et l'accès au toit comptent.",
  },
  dirt: {
    title: "Pourquoi une véranda se salit plus vite que vos fenêtres",
    intro: "Une véranda, c'est beaucoup de verre au même endroit, souvent sous les arbres et en plein soleil. Trois choses la ternissent.",
    points: [
      {
        title: "Le toit reçoit tout",
        text: "Feuilles, pollen, fientes et poussière restent sur une pente faible. La pluie ne les emporte pas : elle les étale, et le toit finit par assombrir toute la pièce.",
      },
      {
        title: "La buée, côté intérieur",
        text: "L'hiver, l'écart de température crée de la condensation sur les vitres. En séchant, elle laisse des voiles et des coulures qu'on voit au premier rayon de soleil.",
      },
      {
        title: "Le contre-jour",
        text: "Une véranda est faite pour la lumière. C'est aussi ce qui montre chaque trace : ce qu'on ne voit pas sur une fenêtre saute aux yeux sur une grande paroi vitrée.",
      },
    ],
  },
  areaTitle: "Où nous lavons les vérandas",
  faqTitle: "Vos questions sur le nettoyage de véranda",
} as const;

/** Questions fréquentes ; les montants viennent du moteur (null : forfait non réglé, chiffré sur devis). */
export function verandaFaq(price: VerandaPriceFacts | null, taxCredit: boolean): Array<{ question: string; answer: string }> {
  const cost = price
    ? `Chez nous, c'est un forfait : ${price.price}${price.priceHt ? ` TTC, soit ${price.priceHt} hors taxes,` : ""} pour une véranda jusqu'à ${WINDOW_VERANDA_M2.parois} m², lavée dedans et dehors, sans le toit.${price.after ? ` Avec le crédit d'impôt de 50 %, il vous en reste ${price.after} à charge.` : ""} ${price.roofs.length > 0 ? `${price.roofs.map((r) => `${r.label} : ${r.price}`).join(". ")}.` : "Avec le toit, ou si elle est plus grande, le prix se fait d'après vos photos."} Le prix exact est écrit sur votre devis, avant toute intervention.`
    : "Elle est chiffrée sur devis, d'après vos photos : la taille, la hauteur et l'accès au toit comptent. Le prix est écrit sur le devis, avant toute intervention.";
  return [
    { question: "Combien coûte le nettoyage d'une véranda ?", answer: cost },
    {
      question: "Comment nettoyer les vitres d'une véranda soi-même ?",
      answer:
        "Choisissez un jour couvert : au soleil, l'eau sèche trop vite et laisse des traces. Dépoussiérez d'abord les montants et les rails, puis lavez à l'eau tiède avec un peu de liquide vaisselle, à l'éponge ou au mouilleur, et passez la raclette de haut en bas. Finissez les bords avec une microfibre sèche. Pour le toit, une perche télescopique depuis le sol suffit souvent. Ne marchez jamais dessus et évitez le nettoyeur haute pression, qui abîme les joints.",
    },
    {
      question: "Lavez-vous aussi le toit de la véranda ?",
      answer:
        "Oui, si vous le demandez et quand on peut l'atteindre sans risque : à la perche, depuis le sol ou une échelle, sans jamais monter dessus. Le toit n'est pas compris dans le premier forfait ; envoyez deux photos et on vous confirme le prix. Si le toit est trop haut ou trop fragile, on vous le dit au moment du devis, avant de venir.",
    },
    ...(taxCredit
      ? [
          {
            question: "Le crédit d'impôt s'applique-t-il à une véranda ?",
            answer:
              "Oui. Le lavage des vitres de votre logement, véranda comprise, fait partie des services à la personne : la moitié de la somme vous revient en crédit d'impôt, que vous soyez imposable ou non, dans la limite des plafonds en vigueur.",
          },
        ]
      : []),
    {
      question: "Tous les combien faut-il laver une véranda ?",
      answer:
        "Une à deux fois par an suffisent le plus souvent : au printemps, après le pollen, et à l'automne, quand les feuilles sont tombées. Sous de grands arbres, un passage de plus peut valoir la peine.",
    },
    {
      question: "Pouvez-vous laver la véranda et les fenêtres le même jour ?",
      answer:
        "Oui, et c'est le plus simple : tout se fait dans le même passage. Dans le formulaire, comptez vos fenêtres, cochez « Une véranda » et dites si le toit est à laver. Le devis détaille chaque ligne.",
    },
  ];
}
