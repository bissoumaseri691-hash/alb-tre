/**
 * Pages de prestations du site (/prestations/{slug}) : une page par prestation de vitres.
 *
 * Une page n'est publiée que si sa prestation est proposée (réglage
 * `collecte.prestationsProposees`). Aucun prix ici : la page explique ce qui fait le prix, et le
 * formulaire demande exactement ces informations. Promesses à valider par le dirigeant (ETAT.md).
 */
import type { ServiceKey, WindowPlace } from "@/lib/domain";

export type ServicePage = {
  slug: string;
  service: ServiceKey;
  /** Lieux proposés dans le formulaire de la page (le premier est présélectionné s'il est seul). */
  places: readonly WindowPlace[];
  /** Nom court (menus, liens). */
  shortName: string;
  h1: string;
  metaTitle: string;
  metaDescription: string;
  intro: string;
  included: readonly string[];
  /** Ce qui fait varier le devis : c'est ce que demande le formulaire. */
  priceFactors: ReadonlyArray<{ title: string; text: string }>;
  faq: ReadonlyArray<{ question: string; answer: string }>;
};

export const SERVICE_PAGES: readonly ServicePage[] = [
  {
    slug: "lavage-vitres-particuliers",
    service: "vitres",
    places: ["maison", "appartement"],
    shortName: "Particuliers",
    h1: "Lavage de vitres pour les particuliers",
    metaTitle: "Laveur de vitres pour particuliers",
    metaDescription:
      "Fenêtres, baies vitrées, vérandas, fenêtres de toit : lavage de vos vitres intérieur et extérieur, une fois ou deux fois par an. Devis gratuit en 2 minutes.",
    intro:
      "Fenêtres, portes-fenêtres, baies vitrées, fenêtres de toit, vérandas : nous lavons vos vitres à l'intérieur comme à l'extérieur, en maison comme en appartement, une fois ou à intervalle régulier.",
    included: [
      "Vitres lavées côté intérieur, côté extérieur, ou les deux",
      "Fenêtres, portes-fenêtres, baies, fenêtres de toit et vérandas",
      "Essuyage des cadres et rebords compris",
      "Matériel et produits apportés par nos soins",
    ],
    priceFactors: [
      { title: "Le nombre et le type de vitres", text: "Une baie vitrée ou une fenêtre à petits carreaux demande plus de temps qu'une fenêtre classique." },
      { title: "Les côtés à laver", text: "Intérieur et extérieur, ou un seul côté si vous faites l'autre vous-même." },
      { title: "La hauteur et l'accès", text: "Plain-pied, étage, fenêtres de toit : l'accès change le matériel et la durée." },
      { title: "Le dernier nettoyage", text: "Des vitres lavées il y a quelques mois vont plus vite que des vitres jamais faites depuis des travaux." },
    ],
    faq: [
      {
        question: "Faut-il être présent pendant l'intervention ?",
        answer:
          "Pour l'intérieur, il faut nous donner accès au logement : vous pouvez être là ou nous confier les clés. Pour l'extérieur seul, un accès au jardin suffit souvent.",
      },
      {
        question: "Que se passe-t-il s'il pleut le jour prévu ?",
        answer:
          "Une petite pluie n'empêche pas de laver l'intérieur. Par forte pluie, nous vous proposons de décaler l'extérieur à un autre jour.",
      },
      {
        question: "Proposez-vous un passage régulier ?",
        answer: "Oui : choisissez « 2 fois par an » ou un autre rythme dans le formulaire, il sera repris dans le devis.",
      },
    ],
  },
  {
    slug: "lavage-vitrines-commerces-bureaux",
    service: "vitres_professionnels",
    places: ["commerce"],
    shortName: "Commerces et bureaux",
    h1: "Lavage de vitrines et de vitres de bureaux",
    metaTitle: "Nettoyage de vitrines et bureaux",
    metaDescription:
      "Vitrines, portes d'entrée, façades vitrées, bureaux : lavage ponctuel ou régulier, en dehors de vos heures d'ouverture si besoin. Devis gratuit pour les pros.",
    intro:
      "Vitrines, portes d'entrée, façades vitrées, cloisons et fenêtres de bureaux : une vitrine nette donne envie d'entrer. Passage ponctuel ou régulier, à l'heure qui gêne le moins votre activité.",
    included: [
      "Vitrines et portes vitrées, intérieur et extérieur",
      "Fenêtres et cloisons vitrées des bureaux",
      "Créneau à convenir, avant l'ouverture ou après la fermeture",
      "Rythme régulier possible : chaque mois, chaque trimestre…",
    ],
    priceFactors: [
      { title: "Le nombre de vitrines et de vitres", text: "Vitrines, portes vitrées et fenêtres se comptent à part dans le formulaire." },
      { title: "La hauteur", text: "Rez-de-chaussée seulement, ou vitres en étage qui demandent un matériel adapté." },
      { title: "La fréquence", text: "Un passage régulier se prépare une fois pour toutes et coûte moins cher qu'une suite de passages isolés." },
      { title: "Les horaires", text: "Précisez vos contraintes d'ouverture : nous les intégrons au planning." },
    ],
    faq: [
      {
        question: "Pouvez-vous intervenir en dehors des heures d'ouverture ?",
        answer: "Oui, c'est même le plus courant pour une vitrine. Indiquez vos horaires dans « Autres précisions ».",
      },
      {
        question: "Le devis et la facture peuvent-ils être au nom de la société ?",
        answer: "Oui : choisissez « Professionnel » à la dernière étape et indiquez le nom de votre société.",
      },
      {
        question: "Avez-vous plusieurs sites à faire ?",
        answer: "Indiquez le premier dans le formulaire et les autres dans vos précisions : nous préparons un devis d'ensemble.",
      },
    ],
  },
  {
    slug: "lavage-vitres-copropriete",
    service: "vitres_copropriete",
    places: ["copropriete"],
    shortName: "Copropriétés",
    h1: "Lavage des vitres des parties communes",
    metaTitle: "Lavage de vitres en copropriété",
    metaDescription:
      "Portes vitrées des halls, sas, fenêtres des cages d'escalier : lavage des vitres des parties communes pour syndics et conseils syndicaux. Devis gratuit.",
    intro:
      "Portes vitrées des halls, sas d'entrée, fenêtres des paliers et des cages d'escalier : pour les syndics et les conseils syndicaux, des parties communes accueillantes toute l'année.",
    included: [
      "Portes vitrées et sas d'entrée, des deux côtés",
      "Fenêtres des paliers et des cages d'escalier",
      "Passages réguliers planifiés avec le syndic",
      "Un seul interlocuteur pour le syndic et le conseil syndical",
    ],
    priceFactors: [
      { title: "Le nombre d'entrées", text: "Chaque hall ou bâtiment compte : indiquez-en le nombre." },
      { title: "Le nombre de vitres", text: "Portes vitrées et fenêtres des parties communes se comptent à part." },
      { title: "La hauteur", text: "Rez-de-chaussée seulement, ou fenêtres de cages d'escalier sur plusieurs étages." },
      { title: "La fréquence", text: "Mensuelle, trimestrielle ou deux fois par an, selon le passage dans l'immeuble." },
    ],
    faq: [
      {
        question: "Travaillez-vous avec les syndics professionnels et bénévoles ?",
        answer: "Oui. Le devis est adressé au syndic ou au conseil syndical, selon ce qui est convenu avec vous.",
      },
      {
        question: "Comment accédez-vous à l'immeuble ?",
        answer:
          "Avec un badge, un code ou par le gardien, selon ce que le syndic nous confie. Les modalités sont fixées avant le premier passage.",
      },
      {
        question: "Le devis peut-il être présenté en assemblée générale ?",
        answer: "Oui. Indiquez la date de l'assemblée dans vos précisions : nous préparons le devis à temps.",
      },
    ],
  },
];

export function servicePageBySlug(slug: string): ServicePage | null {
  return SERVICE_PAGES.find((p) => p.slug === slug) ?? null;
}

/** Pages publiées : seulement les prestations proposées. */
export function offeredServicePages(offered: readonly string[]): ServicePage[] {
  return SERVICE_PAGES.filter((p) => offered.includes(p.service));
}

export function servicePageFor(service: ServiceKey): ServicePage | null {
  return SERVICE_PAGES.find((p) => p.service === service) ?? null;
}
