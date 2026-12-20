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
  /** Sous le nom, dans le logo du pied de page : le métier, pour ne pas être appelé pour autre chose. */
  tagline: string;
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
    // Retour d'un relecteur du 11 décembre 2026 : « Propreté & remise en état » faisait attendre
    // d'autres métiers (débarras, après sinistre) que ceux de l'assurance et de la coopérative.
    tagline: "Nettoyage de vitres",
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
    tagline: SITE_TAGLINE,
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
          text: "Nous confirmons la réception de votre demande et vous demandons, si besoin, les quelques informations manquantes. Un membre de l'équipe prend ensuite le relais.",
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

/** Adresse de la page « Crédit d'impôt ». */
export const TAX_CREDIT_PATH = "/credit-impot";

/** Page officielle de l'Urssaf sur l'avance immédiate (vérifiée le 14 décembre 2026), liée depuis le haut de l'accueil. */
export const URSSAF_ADVANCE_URL = "https://www.urssaf.fr/accueil/services/services-particuliers/service-avance-immediate.html";

/** Ce que les réglages disent du crédit d'impôt (Réglages > Devis) : rien d'écrit ici ne nomme l'entreprise ni la coopérative. */
export type TaxCreditFacts = {
  /** Nom de la société. */
  company: string;
  /** Numéro de déclaration « services à la personne ». */
  declaration: string;
  /** Coopérative qui porte la déclaration et facture les particuliers ; null : déclaration en propre. */
  cooperative: string | null;
  /** Avance immédiate de l'Urssaf proposée. */
  advance: boolean;
};

/**
 * Crédit d'impôt « services à la personne » : section de l'accueil et page dédiée, affichées
 * seulement s'il est activé avec le numéro de déclaration (Réglages > Devis).
 *
 * Règles vérifiées le 10 décembre 2026 sur les sources officielles :
 * - service-public.gouv.fr (fiche F12, vérifiée le 15 avril 2026) : 50 % des dépenses, plafond de
 *   12 000 € par an, majoré de 1 500 € par enfant à charge ou membre du foyer de plus de 65 ans
 *   sans dépasser 15 000 € ; domicile fiscal en France ; résidence principale ou secondaire ; une
 *   facture payée en espèces n'est pas acceptée comme justificatif ;
 * - circulaire « services à la personne » (entretien de la maison) : intérieur du domicile, balcons
 *   et terrasses, propriétaire ou locataire ; prestations spécialisées exclues ; logement donné en
 *   location exclu ;
 * - BOFIP BOI-TVA-LIQ-30-20-80 : TVA à 10 % pour l'entretien de la maison (art. 279 i du CGI) ;
 * - Urssaf (avance immédiate) : gratuite et facultative, inscription par l'organisme, 48 heures
 *   pour valider chaque demande de paiement, fermée aux bénéficiaires de l'APA et de la PCH.
 *
 * Affichage des prix (arrêté du 17 mars 2015, art. 5) : l'avantage fiscal est détaché du prix et
 * écrit plus petit que lui. Aucun prix « après crédit d'impôt » n'est donc mis en avant seul.
 */
export const TAX_CREDIT_COPY = {
  eyebrow: "Crédit d'impôt",
  title: "La moitié de chaque passage vous est rendue",
  intro:
    "Le lavage des vitres de votre logement est un service à la personne. L'État vous rend 50 % de ce que vous payez, que vous soyez imposable ou non.",
  conditions: [
    "Pour les particuliers, dans le logement où ils vivent : résidence principale ou secondaire, propriétaire ou locataire.",
    "Jusqu'à 12 000 € de dépenses par an et par foyer, davantage dans certains cas.",
    "Règlement par virement, carte bancaire, chèque ou CESU.",
  ],
  excluded: "Les commerces, les bureaux et les parties communes de copropriété n'y ont pas droit.",
  pageLink: "Tout comprendre sur le crédit d'impôt",
  sourceLabel: "Le crédit d'impôt expliqué sur impots.gouv.fr",
  sourceUrl: "https://www.impots.gouv.fr/particulier/emploi-domicile",
} as const;

/** Les trois temps du crédit d'impôt (section de l'accueil), selon que l'avance immédiate est proposée ou non. */
export function taxCreditSteps(advance: boolean): ReadonlyArray<{ title: string; text: string }> {
  if (advance) {
    return [
      { title: "Vous recevez votre facture", text: "Au prix de votre devis, toutes taxes comprises." },
      { title: "Vous n'en réglez que la moitié", text: "Avec l'avance immédiate de l'Urssaf, le crédit d'impôt est déduit tout de suite. C'est gratuit." },
      { title: "Ou vous êtes remboursé plus tard", text: "Sans l'avance immédiate, vous réglez la facture entière et les impôts vous rendent la moitié l'année suivante." },
    ];
  }
  return [
    { title: "Vous réglez votre passage", text: "Au prix de votre devis, sans démarche particulière." },
    { title: "Vous recevez l'attestation", text: "Chaque début d'année, une attestation fiscale récapitule ce que vous avez payé." },
    { title: "Les impôts vous rendent 50 %", text: "Vous reportez le montant dans votre déclaration de revenus. Si vous n'êtes pas imposable, la somme vous est versée." },
  ];
}

/** Textes de la page « Crédit d'impôt » (à relire par le dirigeant). */
export const TAX_CREDIT_PAGE = {
  title: "Le crédit d'impôt pour le lavage de vos vitres",
  lead: "Le lavage des vitres de votre logement est un service à la personne. L'État vous rend la moitié de ce que vous payez, que vous soyez imposable ou non.",
  figures: {
    title: "Ce que ça donne sur votre facture",
    intro: "Des exemples calculés avec nos tarifs. Le prix est celui que porte la facture, le crédit d'impôt vient ensuite.",
    columns: { price: "Prix facturé", credit: "Crédit d'impôt", rest: "Reste à votre charge" },
  },
  ways: { title: "Deux façons d'en profiter" },
  who: {
    title: "Qui y a droit",
    yesTitle: "Conditions d'éligibilité",
    yes: [
      "Vous êtes un particulier et votre domicile fiscal est en France.",
      "Nous lavons les vitres du logement où vous vivez : résidence principale ou secondaire, en France.",
      "Vous êtes propriétaire ou locataire, imposable ou non.",
      "Vous réglez autrement qu'en espèces.",
    ],
    noTitle: "Prestations non éligibles",
    no: [
      "Les commerces, les bureaux et les parties communes de copropriété.",
      "Un logement que vous donnez en location.",
      "Le lavage après des travaux (peinture, colle, ciment) : c'est une remise en état, pas de l'entretien courant.",
    ],
    ceiling:
      "Le crédit d'impôt porte sur 12 000 € de dépenses par an et par foyer, tous services à la personne confondus (ménage, jardinage, vitres). Ce plafond monte de 1 500 € par enfant à charge ou par personne de plus de 65 ans dans le foyer, sans dépasser 15 000 €.",
  },
  insurance: {
    title: "Une intervention assurée",
    text: "Nos interventions sont couvertes par une assurance responsabilité civile professionnelle. Si nous abîmons quelque chose chez vous, elle prend en charge la réparation.",
  },
  /** Mention imposée par l'arrêté du 17 mars 2015 (art. 6) sur les offres de services à la personne proposées à distance. */
  quoteNotice:
    "Le vendeur remet gratuitement un devis personnalisé au consommateur à qui il propose une prestation ou un ensemble de prestations dont le prix total est supérieur ou égal à 100 € TTC ou au consommateur qui lui en fait la demande.",
  sourcesTitle: "Sources officielles",
  sourcesChecked: "Règles vérifiées le 10 décembre 2026.",
  sources: [
    { label: "impots.gouv.fr, emploi à domicile", url: "https://www.impots.gouv.fr/particulier/emploi-domicile" },
    { label: "service-public.gouv.fr, crédit d'impôt pour l'emploi à domicile", url: "https://www.service-public.gouv.fr/particuliers/vosdroits/F12" },
    { label: "Urssaf, avance immédiate", url: "https://www.particulier.urssaf.fr/" },
  ],
} as const;

export type TaxCreditWay = { title: string; promise: string; steps: string[]; note: string | null };

/** Les façons de toucher le crédit d'impôt : l'avance immédiate si elle est proposée, puis le remboursement l'année suivante. */
export function taxCreditWays(facts: Pick<TaxCreditFacts, "cooperative" | "advance">): TaxCreditWay[] {
  const account = facts.cooperative ? `votre espace client ${facts.cooperative}` : "votre espace client";
  const classic: TaxCreditWay = {
    title: facts.advance ? "Sans l'avance immédiate" : "Comment ça se passe",
    promise: "Vous êtes remboursé l'année suivante",
    steps: [
      "Vous réglez votre facture en entier, par virement, carte bancaire, chèque ou CESU.",
      "Au début de l'année suivante, vous recevez une attestation fiscale avec le total de l'année.",
      "Vous reportez ce total dans votre déclaration de revenus, case 7DB. Les impôts vous rendent la moitié, par virement si vous n'êtes pas imposable.",
    ],
    note: null,
  };
  if (!facts.advance) return [classic];
  return [
    {
      title: "Avec l'avance immédiate",
      promise: "Vous ne réglez que la moitié",
      steps: [
        `À votre première facture, vous demandez l'avance immédiate depuis ${account}. C'est un service de l'Urssaf, gratuit et facultatif.`,
        "L'Urssaf vous envoie un email pour activer votre compte. Vous le faites une seule fois.",
        "Ensuite, à chaque facture, l'Urssaf vous prévient par email. Vous avez 48 heures pour la valider, puis elle prélève la moitié sur votre compte. L'autre moitié est réglée pour vous.",
      ],
      note: "L'avance immédiate n'est pas ouverte aux bénéficiaires de l'APA ou de la PCH.",
    },
    classic,
  ];
}

/** Qui fait quoi entre la société et l'organisme déclaré « services à la personne ». */
export function taxCreditPartner(facts: TaxCreditFacts): { title: string; intro: string; points: Array<{ title: string; text: string }>; notes: string[] } {
  if (!facts.cooperative) {
    return {
      title: `${facts.company}, organisme déclaré`,
      intro: `Pour ouvrir droit au crédit d'impôt, une prestation doit être facturée par un organisme déclaré « services à la personne ». ${facts.company} est déclarée sous le numéro ${facts.declaration}.`,
      points: [],
      notes: ["Nous intervenons en mode prestataire : vous n'êtes l'employeur de personne et vous n'avez rien à déclarer à l'Urssaf."],
    };
  }
  const coop = facts.cooperative;
  return {
    title: `${facts.company} et la coopérative ${coop}`,
    intro: `Pour ouvrir droit au crédit d'impôt, une prestation doit être facturée par un organisme déclaré « services à la personne ». ${facts.company} est membre de la coopérative ${coop}, déclarée sous le numéro ${facts.declaration}.`,
    points: [
      { title: "Qui vient chez vous ?", text: "Toujours nous. Vous gardez le même interlocuteur, de votre demande jusqu'au dernier coup de raclette." },
      { title: "Qui établit le devis et la facture ?", text: `La coopérative ${coop}, à son en-tête. C'est ce qui vous donne droit au crédit d'impôt.` },
      { title: "À qui réglez-vous ?", text: "À la coopérative, par virement, carte bancaire, chèque ou CESU. Jamais en espèces : l'administration fiscale ne les accepte pas." },
      { title: "Qui vous envoie l'attestation fiscale ?", text: "La coopérative, au début de chaque année, pour votre déclaration de revenus." },
    ],
    notes: [
      "Nous intervenons en mode prestataire : vous n'êtes l'employeur de personne et vous n'avez rien à déclarer à l'Urssaf.",
      "Nos prix pour les particuliers sont affichés toutes taxes comprises. La coopérative facture la TVA à 10 %, le taux réduit de l'entretien de la maison.",
    ],
  };
}

/** Questions de la page « Crédit d'impôt ». */
export function taxCreditFaq(facts: Pick<TaxCreditFacts, "advance">): Array<{ question: string; answer: string }> {
  return [
    {
      question: "Je ne paie pas d'impôt sur le revenu. Est-ce que j'y ai droit ?",
      answer: "Oui. C'est un crédit d'impôt, pas une réduction : si vous n'êtes pas imposable, la somme vous est versée par virement.",
    },
    {
      question: "Dois-je avancer toute la facture ?",
      answer: facts.advance
        ? "Non, si vous choisissez l'avance immédiate de l'Urssaf : vous ne réglez que la moitié à chaque facture. Sinon, vous payez la facture entière et la moitié vous revient l'année suivante."
        : "Oui. Vous réglez la facture entière, et la moitié vous revient l'année suivante, après votre déclaration de revenus.",
    },
    {
      question: "Je suis locataire, ou c'est ma résidence secondaire. Ça marche aussi ?",
      answer: "Oui, dans les deux cas, tant que le logement est en France et que vous l'occupez vous-même.",
    },
    {
      question: "Le crédit d'impôt vaut-il pour mon commerce ou mes bureaux ?",
      answer: "Non. Il est réservé aux particuliers, pour le logement où ils vivent.",
    },
    {
      question: "Y a-t-il un plafond ?",
      answer:
        "Oui : 12 000 € de dépenses par an et par foyer, tous services à la personne confondus, soit 6 000 € de crédit d'impôt. Ce plafond est relevé pour les enfants à charge et les personnes de plus de 65 ans.",
    },
    {
      question: "Comment je le déclare ?",
      answer: "Vous recevez chaque début d'année une attestation fiscale. Le montant est à reporter dans votre déclaration de revenus, case 7DB.",
    },
    {
      question: "Puis-je payer en espèces ?",
      answer: "Non. Une facture réglée en espèces n'est pas acceptée par l'administration fiscale. Le règlement s'effectue par virement bancaire, carte bancaire, chèque ou CESU.",
    },
  ];
}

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
  taxCredit: "Particuliers : crédit d'impôt de 50 % sur chaque passage (services à la personne), dans la limite des plafonds en vigueur.",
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
  /** Affichée seulement si le crédit d'impôt est activé (Réglages > Devis). */
  needsTaxCredit?: boolean;
};

/** Questions fréquentes de l'accueil (réponses à valider par le dirigeant). Sans `theme` : toujours affichée. */
export const HOME_FAQ: readonly FaqItem[] = [
  {
    question: "Le devis est-il payant ?",
    answer: "Non. Le devis est gratuit et sans engagement. Plus votre demande est précise (nombre de fenêtres, étage, photos), plus il est juste dès le départ.",
  },
  {
    theme: "vitres",
    needsTaxCredit: true,
    question: "Ai-je droit au crédit d'impôt ?",
    answer:
      "Oui si vous êtes un particulier et que nous lavons les vitres du logement où vous vivez : la moitié de ce que vous payez vous est rendue, que vous soyez imposable ou non. Les commerces, les bureaux et les copropriétés ne sont pas concernés.",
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
    answer: "Oui, nous intervenons le samedi et le dimanche. Précisez votre préférence lors de votre demande de devis, un créneau vous sera proposé selon nos disponibilités.",
  },
  {
    theme: "vitres",
    question: "Que se passe-t-il s'il pleut le jour prévu ?",
    answer: "Une pluie fine ne gêne pas le lavage des vitres. En cas de forte pluie ou de vent, nous vous prévenons et convenons ensemble d'un report, sans frais.",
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

export function faqFor(theme: SiteTheme, opts: { guarantee?: boolean; weekend?: boolean; taxCredit?: boolean } = {}): FaqItem[] {
  return HOME_FAQ.filter(
    (item) =>
      (!item.theme || item.theme === theme) &&
      (!item.needsGuarantee || opts.guarantee === true) &&
      (!item.needsWeekend || opts.weekend === true) &&
      (!item.needsTaxCredit || opts.taxCredit === true),
  );
}
