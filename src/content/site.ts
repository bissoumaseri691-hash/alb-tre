/**
 * Textes du site vitrine (argumentaire, étapes, questions fréquentes).
 *
 * Choix : ces textes longs sont versionnés ici, relus comme du code, plutôt que stockés dans les
 * réglages. Tout ce qui identifie l'entreprise (nom, téléphone, adresse, ville, rayon) vient des
 * réglages en base et n'apparaît JAMAIS ici. Les promesses commerciales sont à valider par le
 * dirigeant (ETAT.md) : aucun avis, chiffre ou label n'est inventé.
 *
 * Ce qui est AFFICHÉ dépend du réglage `collecte.prestationsProposees` : un groupe n'apparaît que
 * si l'une de ses prestations est proposée. Aujourd'hui (5 décembre 2026) la société ne fait que
 * du lavage de vitres ; les autres textes attendent leur réactivation.
 *
 * Les clés de prestation sont celles du catalogue (`SERVICES`, src/lib/domain) : le formulaire
 * envoie la même clé au CRM.
 */
import type { ServiceKey } from "@/lib/domain";

export const SITE_TAGLINE = "Propreté & remise en état";

/** Métier mis en avant : vitres seulement, ou nettoyage au sens large. */
export type SiteTheme = "vitres" | "nettoyage";

export type ServiceGroup = {
  id: string;
  theme: SiteTheme;
  title: string;
  pitch: string;
  services: ReadonlyArray<{ key: ServiceKey; name: string; detail: string }>;
};

/** Prestations présentées sur l'accueil, regroupées comme les cherchent les clients. */
export const SERVICE_GROUPS: readonly ServiceGroup[] = [
  {
    id: "vitres-particuliers",
    theme: "vitres",
    title: "Particuliers",
    pitch: "Des vitres nettes et sans traces chez vous, sans sortir l'escabeau.",
    services: [
      { key: "vitres", name: "Vitres de votre logement", detail: "Fenêtres, baies vitrées, portes-fenêtres et vérandas." },
    ],
  },
  {
    id: "vitres-professionnels",
    theme: "vitres",
    title: "Commerces et bureaux",
    pitch: "Une vitrine propre donne envie d'entrer. Passage ponctuel ou régulier, planifié avec vous.",
    services: [
      { key: "vitres_professionnels", name: "Vitrines et vitres de bureaux", detail: "Vitrines, portes vitrées, cloisons et fenêtres de vos locaux." },
    ],
  },
  {
    id: "vitres-copropriete",
    theme: "vitres",
    title: "Copropriétés",
    pitch: "Pour les syndics et conseils syndicaux : des parties communes accueillantes toute l'année.",
    services: [
      { key: "vitres_copropriete", name: "Vitres des parties communes", detail: "Halls d'entrée, portes vitrées, cages d'escalier." },
    ],
  },
  {
    id: "remise-en-etat",
    theme: "nettoyage",
    title: "Remise en état",
    pitch: "Poussière de plâtre, traces de peinture, résidus de colle : le logement ou le local redevient utilisable.",
    services: [
      { key: "apres_travaux", name: "Nettoyage après travaux", detail: "Rénovation, peinture, sols : dépoussiérage complet et finitions." },
      { key: "fin_de_chantier", name: "Nettoyage de fin de chantier", detail: "Pour les artisans et entreprises du bâtiment, avant la livraison." },
    ],
  },
  {
    id: "fin-de-bail",
    theme: "nettoyage",
    title: "Fin de bail et déménagement",
    pitch: "Un logement prêt pour l'état des lieux : cuisine, salle de bain, vitres intérieures, sols.",
    services: [
      { key: "fin_de_bail", name: "Ménage de fin de bail", detail: "Avant l'état des lieux de sortie." },
      { key: "apres_demenagement", name: "Nettoyage après déménagement", detail: "Avant d'emménager ou de remettre les clés." },
    ],
  },
  {
    id: "textiles",
    theme: "nettoyage",
    title: "Canapés, matelas, tapis",
    pitch: "Nettoyage en profondeur à domicile des textiles qu'on ne peut pas mettre en machine.",
    services: [
      { key: "canape", name: "Nettoyage de canapé", detail: "Tissu ou microfibre : taches, odeurs, assises ternies." },
      { key: "matelas", name: "Nettoyage de matelas", detail: "Taches et odeurs, sans déplacer le matelas." },
      { key: "tapis", name: "Nettoyage de tapis", detail: "Tapis du quotidien, nettoyés sur place." },
      { key: "moquette", name: "Nettoyage de moquette", detail: "Pièces de vie, chambres, bureaux." },
    ],
  },
  {
    id: "professionnels",
    theme: "nettoyage",
    title: "Entretien des locaux",
    pitch: "Un entretien régulier, planifié avec vous, et une équipe qui connaît vos locaux.",
    services: [
      { key: "bureaux_commerces", name: "Bureaux et commerces", detail: "Passages réguliers, en dehors de vos heures d'ouverture si besoin." },
      { key: "parties_communes", name: "Parties communes", detail: "Halls, escaliers, paliers : pour les syndics et les copropriétés." },
    ],
  },
];

/** Groupes à afficher : seulement les prestations proposées, groupes vides retirés. */
export function visibleGroups(offered: readonly string[]): ServiceGroup[] {
  return SERVICE_GROUPS.map((g) => ({ ...g, services: g.services.filter((s) => offered.includes(s.key)) })).filter(
    (g) => g.services.length > 0,
  );
}

/** « vitres » si toutes les prestations proposées sont des prestations de vitres. */
export function siteTheme(offered: readonly string[]): SiteTheme {
  const groups = visibleGroups(offered);
  return groups.length > 0 && groups.every((g) => g.theme === "vitres") ? "vitres" : "nettoyage";
}

export type ThemeCopy = {
  /** Intitulé du métier (images de partage, description), complété par « à {ville} ». */
  headline: string;
  /** Titre de l'accueil (h1), complété par « à {ville} » : le résultat plutôt que le service. */
  heroHeadline: string;
  /** Petit titre au-dessus du h1 (« Laveur de vitres · Sud Seine-et-Marne ») ; null : la zone seule. */
  heroEyebrow: string | null;
  lead: string;
  servicesTitle: string;
  servicesIntro: string;
  /**
   * Titre de l'onglet et des résultats de recherche (« Laveur de vitres à Melun… ») : la
   * formulation la plus recherchée du métier (recherche de mots-clés du 7 décembre 2026,
   * docs/visibilite-locale.md). Le titre de l'accueil (h1) est `heroHeadline`.
   */
  searchHeadline: string;
  /** Fin de la description pour les moteurs de recherche (après « … à {ville} »). */
  metaServices: string;
  footerIntro: string;
};

export const THEME_COPY: Record<SiteTheme, ThemeCopy> = {
  vitres: {
    headline: "Lavage de vitres",
    // Choisi par le dirigeant le 7 décembre 2026.
    heroHeadline: "Des vitres impeccables",
    heroEyebrow: "Laveur de vitres",
    searchHeadline: "Laveur de vitres",
    lead: "Fenêtres, baies vitrées, vérandas et vitrines, côté intérieur comme côté extérieur. Pour les maisons, les commerces et les copropriétés, avec un devis clair avant toute intervention.",
    servicesTitle: "Des vitres impeccables, chez vous comme dans vos locaux",
    servicesIntro: "Intervention ponctuelle ou passage régulier. Choisissez votre cas : le formulaire est prérempli.",
    metaServices: "fenêtres, baies vitrées, vérandas, vitrines, bureaux et copropriétés",
    footerIntro: "Lavage de vitres pour les particuliers, les commerces, les bureaux et les copropriétés",
  },
  nettoyage: {
    headline: "Nettoyage et remise en état",
    heroHeadline: "Nettoyage et remise en état",
    heroEyebrow: null,
    searchHeadline: "Entreprise de nettoyage",
    lead: "Après travaux, fin de bail, canapés, matelas, bureaux : nous rendons vos lieux propres, dans le détail, avec un devis clair avant toute intervention.",
    servicesTitle: "Du logement au chantier, un nettoyage à la hauteur",
    servicesIntro: "Chaque intervention est préparée selon le lieu, son état et vos délais. Choisissez une prestation : le formulaire est prérempli.",
    metaServices: "après travaux, fin de bail, canapés, matelas, bureaux et copropriétés",
    footerIntro: "Nettoyage et remise en état pour les particuliers, les professionnels et les copropriétés",
  },
};

export type HowItWorksStep = { title: string; text: string };

/**
 * Étapes réelles du circuit. `autoReply` (voir `src/lib/site/auto-reply.ts`) : un message
 * automatique part vraiment ; sinon (pas d'email ni de SMS branché, ou simulation), on annonce
 * un rappel par l'équipe : le site ne promet jamais un message qui ne part pas.
 */
export function howItWorks(autoReply: boolean): HowItWorksStep[] {
  return [
    {
      title: "Vous décrivez votre besoin",
      text: "Deux minutes suffisent : la prestation, votre code postal et un moyen de vous joindre. Des photos aident, mais ne sont pas obligatoires.",
    },
    autoReply
      ? {
          title: "Nous revenons vers vous",
          text: "Notre assistant automatique confirme la réception et vous demande, si besoin, les quelques informations manquantes. Un membre de l'équipe prend ensuite le relais.",
        }
      : {
          title: "Nous vous rappelons",
          text: "Un membre de l'équipe vous rappelle rapidement pour confirmer votre demande et préciser, si besoin, les quelques informations manquantes.",
        },
    {
      title: "Devis, puis intervention",
      text: "Vous recevez un devis clair avant toute intervention. Le jour venu, nous faisons le point avec vous à la fin.",
    },
  ];
}

export type Commitment = { title: string; text: string };

export const COMMITMENTS: ReadonlyArray<Commitment> = [
  { title: "Devis gratuit", text: "Sans engagement, établi à partir de votre besoin réel." },
  { title: "Un suivi simple", text: "Notre équipe suit votre demande, du premier échange à l'intervention." },
  { title: "Particuliers et pros", text: "Logements, commerces, bureaux et copropriétés." },
];

/**
 * Engagements du haut de l'accueil. Société de vitres : formulés pour les vitres ; « une fois ou
 * toute l'année » seulement si des formules régulières sont proposées (remises de la grille).
 */
export function heroCommitments(theme: SiteTheme, opts: { formulas: boolean; guarantee?: boolean; discountScope?: string; quoteWithinHours?: number | null },
): ReadonlyArray<Commitment> {
  if (theme !== "vitres") return COMMITMENTS;
  return [
    // Délai réglé (Réglages > Site) : la promesse des publicités ; sinon la durée de la demande.
    opts.quoteWithinHours
      ? { title: `Devis gratuit sous ${opts.quoteWithinHours} h`, text: "Demande en 2 minutes, sans engagement. Photos bienvenues." }
      : { title: "Devis gratuit en 2 minutes", text: "Sans engagement, établi d'après vos vitres. Photos bienvenues." },
    // Garantie réglée (Réglages > Grille > Contrat d'entretien) : la promesse des publicités, mot pour mot.
    opts.guarantee
      ? { title: "Zéro trace garanti", text: "Si une trace subsiste après notre passage, nous repassons gratuitement." }
      : { title: "Un suivi de bout en bout", text: "Notre équipe vous accompagne, de votre demande jusqu'au dernier coup de raclette." },
    opts.formulas
      ? { title: "Une fois ou toute l'année", text: `Passage ponctuel ou formule régulière, avec une remise ${opts.discountScope ?? "à chaque passage"}.` }
      : COMMITMENTS[2],
  ];
}

/**
 * Crédit d'impôt « services à la personne » : section de l'accueil et mention du haut de page,
 * affichées seulement s'il est activé avec le numéro de déclaration (Réglages > Devis).
 * Règles vérifiées le 7 décembre 2026 (impots.gouv.fr, servicesalapersonne.gouv.fr) : 50 % des
 * sommes versées, remboursé aux foyers non imposables, plafond de 12 000 € de dépenses par an
 * (majoré dans certains cas) ; parties communes de copropriété et locaux professionnels exclus.
 */
export const TAX_CREDIT_COPY = {
  eyebrow: "Crédit d'impôt",
  /** Titre en deux temps : le chiffre en grand, puis la phrase. */
  rate: "50\u00a0%",
  title: "de chaque passage vous revient",
  intro:
    "Le lavage des vitres de votre logement fait partie des services à la personne : chaque passage ouvre droit à un crédit d'impôt de 50 %, que vous soyez imposable ou non.",
  steps: [
    { title: "Vous réglez votre passage", text: "Au prix de votre devis, sans démarche particulière." },
    { title: "Nous vous envoyons l'attestation", text: "Chaque année, une attestation fiscale récapitule les sommes versées." },
    {
      title: "Vous récupérez 50 %",
      text: "Vous reportez le montant sur votre déclaration de revenus : la moitié est déduite de votre impôt, ou remboursée si vous n'êtes pas imposable.",
    },
  ],
  conditions: [
    "Pour les particuliers, à leur domicile (résidence principale ou secondaire), locataires comme propriétaires.",
    "Dans la limite des plafonds légaux : 12 000 € de dépenses par an et par foyer, davantage dans certains cas.",
    "Hors commerces, bureaux et parties communes de copropriété.",
  ],
  /** Mention courte du haut de l'accueil. */
  heroNote: "Particuliers : 50 % de crédit d'impôt sur chaque passage.",
  sourceLabel: "Le crédit d'impôt expliqué sur impots.gouv.fr",
  sourceUrl: "https://www.impots.gouv.fr/particulier/emploi-domicile",
} as const;

/**
 * Formules d'abonnement de l'accueil (textes à relire par le dirigeant). Les remises ne sont pas
 * ici : elles sont lues dans la grille tarifaire des vitres (voir `src/lib/site/formulas.ts`).
 */
export const FORMULAS_COPY = {
  eyebrow: "Formules",
  title: "Des vitres nettes toute l'année, pour moins cher",
  /** `{portee}` : « à chaque passage » ou « dès le 2e passage » (réglage de la grille). */
  intro: "Choisissez un passage régulier : la remise s'applique {portee}, et nous regroupons les passages par secteur pour venir au bon moment.",
  note: "Remise calculée sur le devis de chaque passage. Le minimum d'intervention s'applique toujours.",
  /** Ajouté à la note quand la remise commence au 2e passage. */
  noteFromSecond: "Le 1er passage est au tarif sans remise.",
  /** Affiché seulement si le crédit d'impôt est activé (Réglages > Devis, avec le numéro de déclaration). */
  taxCredit:
    "Particuliers : 50 % de crédit d'impôt sur chaque passage (services à la personne), dans la limite des plafonds en vigueur.",
  cta: "Demander mon devis",
  highlight: "Conseillée",
  items: {
    semestriel: { name: "Deux saisons", rhythm: "2 passages par an", text: "Au printemps et à l'automne, pour retrouver des vitres nettes deux fois par an." },
    trimestriel: { name: "Quatre saisons", rhythm: "1 passage tous les 3 mois", text: "Le bon rythme pour une maison : les vitres n'ont jamais le temps de s'encrasser." },
    mensuel: { name: "Chaque mois", rhythm: "1 passage par mois", text: "Pour les commerces et ceux qui veulent des vitres toujours impeccables." },
  },
  /** Formule mise en avant (bordure et étiquette). */
  highlighted: "trimestriel",
} as const;

export type FaqItem = {
  question: string;
  answer: string;
  theme?: SiteTheme;
  /** Affichée seulement si la garantie « zéro trace » est réglée. */
  needsGuarantee?: boolean;
  /** Affichée seulement si les interventions du week-end sont annoncées (Réglages > Site). */
  needsWeekend?: boolean;
};

/** Questions fréquentes de l'accueil (réponses à valider par le dirigeant). Sans `theme` : toujours affichée. */
export const HOME_FAQ: readonly FaqItem[] = [
  {
    question: "Le devis est-il payant ?",
    answer: "Non. Le devis est gratuit et sans engagement. Plus votre demande est précise (nombre de fenêtres, étage, photos), plus il est juste dès le départ.",
  },
  {
    theme: "vitres",
    question: "Lavez-vous l'intérieur et l'extérieur des vitres ?",
    answer: "Oui, selon l'accès. Précisez dans votre demande ce que vous souhaitez : nous en tenons compte dans le devis.",
  },
  {
    theme: "vitres",
    question: "Proposez-vous un passage régulier ?",
    answer: "Oui, en particulier pour les commerces, les bureaux et les copropriétés. Le rythme des passages est fixé avec vous dans le devis.",
  },
  {
    theme: "vitres",
    needsGuarantee: true,
    question: "Et s'il reste une trace après votre passage ?",
    answer: "Chaque vitre est contrôlée avant notre départ. Si une trace subsiste, signalez-la : nous repassons gratuitement.",
  },
  {
    theme: "vitres",
    needsWeekend: true,
    question: "Intervenez-vous le week-end ?",
    answer: "Oui, sur demande : dites-le dans votre demande de devis, nous vous proposons un créneau le samedi ou le dimanche selon nos disponibilités.",
  },
  {
    theme: "vitres",
    question: "Que se passe-t-il s'il pleut le jour prévu ?",
    answer: "Une pluie fine ne gêne pas le lavage des vitres. En cas de forte pluie ou de vent, nous vous prévenons et nous reportons le passage, sans frais.",
  },
  {
    question: "Faut-il être présent pendant l'intervention ?",
    answer: "Il faut au moins nous donner accès aux vitres à nettoyer, par exemple en nous confiant les clés pour l'intérieur. Nous convenons des modalités ensemble avant l'intervention.",
  },
  {
    question: "Apportez-vous le matériel et les produits ?",
    answer: "Oui, nous venons avec le matériel et les produits adaptés à la prestation.",
  },
  {
    question: "Que deviennent mes informations ?",
    answer: "Elles servent uniquement à traiter votre demande et ne sont jamais revendues. Vous pouvez demander à tout moment à les consulter ou à les effacer.",
  },
];

export function faqFor(theme: SiteTheme, opts: { guarantee?: boolean; weekend?: boolean } = {}): FaqItem[] {
  return HOME_FAQ.filter(
    (item) => (!item.theme || item.theme === theme) && (!item.needsGuarantee || opts.guarantee === true) && (!item.needsWeekend || opts.weekend === true),
  );
}
