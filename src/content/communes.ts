/**
 * Pages « Lavage de vitres à {commune} » : un texte PROPRE à chaque commune.
 *
 * Règle éditoriale (pages locales et référencement) : chaque page doit être utile en elle-même
 * (bâti, contraintes du lieu, conseils, questions fréquentes propres à la commune). Pas de
 * gabarit où seul le nom change : Google traite ces pages comme des « pages satellites » et les
 * pénalise. Ajouter une commune = écrire un vrai texte pour elle.
 *
 * Ce qui décide QUELLES communes ont une page : le réglage `site.secteurs` (en base). Ce fichier
 * n'est qu'une bibliothèque de textes ; une commune réglée sans texte ici n'a pas de page.
 *
 * Identifiants vérifiés le 5 décembre 2026 (le 12 décembre pour Thomery, Bourron-Marlotte,
 * Vulaines-sur-Seine, Héricy, Samoreau et Chailly-en-Bière) avec la Géoplateforme (BAN,
 * `GET https://data.geopf.fr/geocodage/search?type=municipality`) : code INSEE, code postal
 * principal, centre de la commune. Les faits locaux cités sont volontairement généraux et
 * vérifiables ; les promesses (méthodes, délais) sont à valider par le dirigeant (ETAT.md).
 */

export type CommuneContent = {
  /** Code INSEE (clé du réglage `site.secteurs`). */
  citycode: string;
  /** Segment d'adresse : /lavage-de-vitres/{slug}. */
  slug: string;
  name: string;
  /** « à Melun », « au Mée-sur-Seine » (préposition correcte devant le nom). */
  inName: string;
  postcode: string;
  lat: number;
  lng: number;
  /** Description pour les moteurs de recherche (environ 150 caractères, propre à la page). */
  metaDescription: string;
  intro: string;
  /** Ce que nous rencontrons sur place : trois points propres à la commune. */
  highlights: ReadonlyArray<{ title: string; text: string }>;
  /** Conseil pratique propre à la commune. */
  advice: string;
  faq: ReadonlyArray<{ question: string; answer: string }>;
};

export const COMMUNES: readonly CommuneContent[] = [
  {
    citycode: "77288",
    slug: "melun",
    name: "Melun",
    inName: "à Melun",
    postcode: "77000",
    lat: 48.541332,
    lng: 2.655743,
    metaDescription:
      "Nettoyage de vitres à Melun : appartements, vitrines du centre-ville, bureaux et halls de copropriété. Passage ponctuel ou régulier, devis gratuit en ligne.",
    intro:
      "Préfecture de la Seine-et-Marne, Melun réunit immeubles du centre et de l'île Saint-Étienne, résidences des Hauts de Melun, maisons individuelles, commerces et bureaux. Nous y lavons les vitres des particuliers, des commerçants et des copropriétés, une fois ou à intervalle régulier.",
    highlights: [
      {
        title: "Appartements en étage",
        text: "En immeuble, les vitres se lavent le plus souvent depuis l'intérieur : fenêtres oscillo-battantes, portes-fenêtres de balcon, baies coulissantes. Indiquez l'étage et la présence d'un ascenseur, nous organisons l'intervention en conséquence.",
      },
      {
        title: "Vitrines du centre-ville",
        text: "Dans les rues commerçantes, la vitrine est la première chose que voit le client. Nous convenons avec vous d'un créneau qui ne gêne pas la vente, par exemple avant l'ouverture.",
      },
      {
        title: "Halls de copropriété",
        text: "Portes vitrées et sas d'entrée marquent vite : traces de mains, poussière de la rue. Un passage régulier, fixé avec le syndic, garde les halls accueillants.",
      },
    ],
    advice:
      "En centre-ville, la poussière de la circulation grise les vitres côté rue bien plus vite que côté cour : si vous voulez limiter le budget, faites laver plus souvent la façade sur rue et moins souvent le reste.",
    faq: [
      {
        question: "Intervenez-vous dans les résidences avec digicode ou gardien ?",
        answer:
          "Oui. Indiquez-nous simplement comment accéder au logement ou au hall : nous convenons des modalités avec vous, ou avec le gardien pour les parties communes.",
      },
      {
        question: "Pouvez-vous laver les vitres d'un cabinet ou d'un bureau à Melun ?",
        answer:
          "Oui, une fois ou chaque mois, en dehors de vos heures de réception si vous le souhaitez. Choisissez « Commerce ou bureaux » dans le formulaire.",
      },
    ],
  },
  {
    citycode: "77285",
    slug: "le-mee-sur-seine",
    name: "Le Mée-sur-Seine",
    inName: "au Mée-sur-Seine",
    postcode: "77350",
    lat: 48.539936,
    lng: 2.634149,
    metaDescription:
      "Nettoyage de vitres au Mée-sur-Seine : baies vitrées de pavillons, vérandas, fenêtres de résidences et halls de copropriété. Devis gratuit avec photos.",
    intro:
      "Voisine immédiate de Melun, en bord de Seine, Le Mée-sur-Seine compte de nombreux pavillons avec jardin et des résidences collectives. Nous y lavons les vitres des maisons, des appartements et des parties communes.",
    highlights: [
      {
        title: "Baies coulissantes sur jardin",
        text: "Les grandes baies qui donnent sur le jardin prennent la pluie, la terre et le pollen côté extérieur. L'essuyage des cadres et rebords est compris ; si les rails sont très encrassés, dites-le dans le formulaire.",
      },
      {
        title: "Vérandas",
        text: "Une véranda se lave dedans et dehors, et le toit aussi si vous le demandez, quand il est accessible en sécurité. Deux photos nous suffisent souvent pour la chiffrer.",
      },
      {
        title: "Résidences et copropriétés",
        text: "Portes vitrées des halls, fenêtres des cages d'escalier : nous proposons un passage planifié avec le syndic ou le conseil syndical.",
      },
    ],
    advice:
      "Bon repère pour une maison : un lavage au début du printemps, une fois les pluies d'hiver passées, puis un second à l'automne. Les vitres restent nettes toute l'année sans y penser.",
    faq: [
      {
        question: "Mes baies vitrées donnent sur le jardin : devez-vous y accéder ?",
        answer:
          "Oui, pour laver l'extérieur. Il suffit de nous ouvrir le portail ou de nous indiquer l'accès au jardin ; vous pouvez le préciser dans le formulaire.",
      },
      {
        question: "Lavez-vous les fenêtres de l'étage d'un pavillon ?",
        answer:
          "Oui. Beaucoup se lavent depuis l'intérieur ; pour les autres, nous prévoyons le matériel adapté. Indiquez la hauteur de la maison dans le formulaire.",
      },
    ],
  },
  {
    citycode: "77152",
    slug: "dammarie-les-lys",
    name: "Dammarie-les-Lys",
    inName: "à Dammarie-les-Lys",
    postcode: "77190",
    lat: 48.515139,
    lng: 2.62042,
    metaDescription:
      "Nettoyage de vitres à Dammarie-les-Lys : vitrines et show-rooms des zones commerciales, bureaux, maisons et résidences. Passage ponctuel ou contrat régulier.",
    intro:
      "Collée à Melun, Dammarie-les-Lys réunit quartiers pavillonnaires, résidences, zones commerciales et entreprises. Nous y intervenons pour les particuliers comme pour les professionnels.",
    highlights: [
      {
        title: "Commerces et show-rooms",
        text: "Vitrines, portes automatiques, façades vitrées d'exposition : nous intervenons une fois ou selon un calendrier fixé avec vous, pour que la façade reste nette d'un passage à l'autre.",
      },
      {
        title: "Bureaux et locaux d'entreprise",
        text: "Fenêtres, cloisons vitrées, accueil : nous convenons d'un créneau qui ne perturbe pas votre activité et d'un rythme de passage adapté.",
      },
      {
        title: "Maisons et résidences",
        text: "Fenêtres, portes-fenêtres, fenêtres de toit : comptez-les simplement dans le formulaire, le devis est préparé à partir de là.",
      },
    ],
    advice:
      "Pour une vitrine au bord d'une route passante ou d'un parking, un passage mensuel garde une façade présentable ; pour un logement, deux passages par an suffisent le plus souvent.",
    faq: [
      {
        question: "Pouvez-vous intervenir sur plusieurs sites d'une même entreprise ?",
        answer:
          "Oui. Indiquez le premier site dans le formulaire et les autres dans « Autres précisions » : nous préparons un devis d'ensemble.",
      },
      {
        question: "Lavez-vous les vitres en hauteur d'un local professionnel ?",
        answer:
          "Indiquez « 2 étages ou plus » et joignez une photo de la façade : nous vous dirons si une visite ou un matériel particulier est nécessaire avant le devis.",
      },
    ],
  },
  {
    citycode: "77487",
    slug: "vaux-le-penil",
    name: "Vaux-le-Pénil",
    inName: "à Vaux-le-Pénil",
    postcode: "77000",
    lat: 48.528366,
    lng: 2.684421,
    metaDescription:
      "Nettoyage de vitres à Vaux-le-Pénil : maisons avec jardin, fenêtres de toit, bureaux des zones d'activités. Devis gratuit, passage ponctuel ou régulier.",
    intro:
      "Au sud-est de Melun, Vaux-le-Pénil associe quartiers résidentiels, maisons avec jardin et zones d'activités. Nous y lavons les vitres des logements comme celles des entreprises.",
    highlights: [
      {
        title: "Locaux d'activité",
        text: "Accueils vitrés, bureaux, show-rooms : nous organisons des passages réguliers adaptés à vos horaires, sans interrompre le travail des équipes.",
      },
      {
        title: "Maisons avec jardin",
        text: "Baies, portes-fenêtres et vérandas ouvrent souvent sur le jardin : feuilles et pluie les marquent vite. Un passage au printemps et un à l'automne les gardent nettes.",
      },
      {
        title: "Fenêtres de toit",
        text: "Les combles aménagés ont souvent des fenêtres de toit : comptez-les à part dans le formulaire, elles demandent un peu plus de temps qu'une fenêtre classique.",
      },
    ],
    advice:
      "Après des travaux chez vous ou à côté, attendez la fin du chantier avant de faire laver les vitres : la poussière reviendrait sinon dès les premiers jours.",
    faq: [
      {
        question: "Vaux-le-Pénil a le même code postal que Melun : faut-il le préciser ?",
        answer:
          "Oui, indiquez « Vaux-le-Pénil » dans le champ Ville en plus du code postal 77000 : cela évite toute confusion lors de la préparation du devis.",
      },
      {
        question: "Proposez-vous un entretien régulier pour une entreprise ?",
        answer:
          "Oui : choisissez « Tous les mois » ou « Tous les 3 mois » dans le formulaire. Le rythme et les créneaux sont ensuite fixés ensemble dans le devis.",
      },
    ],
  },
  {
    citycode: "77186",
    slug: "fontainebleau",
    name: "Fontainebleau",
    inName: "à Fontainebleau",
    postcode: "77300",
    lat: 48.40781,
    lng: 2.70278,
    metaDescription:
      "Nettoyage de vitres à Fontainebleau : fenêtres anciennes à petits carreaux, vitrines de la rue Grande, maisons en lisière de forêt. Devis gratuit en ligne.",
    intro:
      "Entre le château et la forêt, Fontainebleau compte de nombreux immeubles anciens, des maisons de caractère et des commerces très fréquentés. Nous y lavons les vitres des particuliers, des commerces et des copropriétés.",
    highlights: [
      {
        title: "Fenêtres anciennes à petits carreaux",
        text: "Dans le centre historique, beaucoup de fenêtres ont des petits bois et des vitres anciennes, plus fragiles : elles se lavent carreau par carreau, avec des produits doux. Cochez l'option « petits carreaux », c'est ce qui fait varier le temps d'intervention.",
      },
      {
        title: "Commerces du centre",
        text: "Rue Grande et dans les rues voisines, la vitrine est la première image de la boutique. Nous convenons d'un passage régulier, à l'heure qui vous arrange.",
      },
      {
        title: "Maisons en lisière de forêt",
        text: "Près des bois, pollen au printemps, sève et feuilles à l'automne se déposent sur les vitres : deux passages par an au moins les gardent claires.",
      },
    ],
    advice:
      "Au printemps, attendez la fin de la floraison des arbres pour faire laver les vitres : le nettoyage tiendra bien plus longtemps.",
    faq: [
      {
        question: "Mon immeuble est ancien et sans ascenseur : est-ce un problème ?",
        answer:
          "Non. Indiquez simplement l'étage dans le formulaire : nous en tenons compte pour organiser l'intervention et prévoir le matériel.",
      },
      {
        question: "Intervenez-vous dans un logement loué aux visiteurs, entre deux séjours ?",
        answer:
          "Oui. Choisissez « À une date précise » et indiquez dans vos précisions comment récupérer les clés : nous vous proposons un créneau entre deux locations, selon nos disponibilités.",
      },
      {
        question: "Lavez-vous les parties communes des copropriétés du centre-ville ?",
        answer:
          "Oui : portes du hall, sas et cages d'escalier vitrées, à un rythme fixé avec le syndic ou le conseil syndical. Les appartements se lavent à la demande de chaque copropriétaire, sur un devis à part.",
      },
      {
        question: "Mes fenêtres ont du verre ancien, un peu ondulé : risque-t-il quelque chose ?",
        answer:
          "Non, s'il est lavé à la main, à l'eau savonneuse et à la raclette souple, sans grattoir sur le verre. Si un carreau est déjà fêlé ou mal tenu par son mastic, signalez-le : nous le regardons ensemble avant de commencer.",
      },
    ],
  },
  {
    citycode: "77014",
    slug: "avon",
    name: "Avon",
    inName: "à Avon",
    postcode: "77210",
    lat: 48.412996,
    lng: 2.728925,
    metaDescription:
      "Nettoyage de vitres à Avon : appartements et résidences près de la gare, pavillons, logements à louer ou à vendre. Devis gratuit, une estimation suffit.",
    intro:
      "Voisine de Fontainebleau, Avon accueille la gare de Fontainebleau-Avon, des résidences, des quartiers pavillonnaires et des maisons en bordure de forêt. Nous y lavons les vitres des appartements, des maisons et des petites copropriétés.",
    highlights: [
      {
        title: "Résidences et petits immeubles",
        text: "Fenêtres d'appartements lavées depuis l'intérieur, portes vitrées des halls : sur demande ou à intervalle régulier.",
      },
      {
        title: "Pavillons et maisons de ville",
        text: "Fenêtres, portes-fenêtres, baies : quelques photos jointes au formulaire suffisent souvent pour un devis précis, sans visite.",
      },
      {
        title: "Avant une location ou une vente",
        text: "Avant une mise en location, des visites ou un état des lieux, des vitres propres changent la première impression d'un logement.",
      },
    ],
    advice:
      "Si vous mettez votre logement en vente, faites laver les vitres juste avant les photos de l'annonce : la lumière entre mieux et les pièces paraissent plus grandes.",
    faq: [
      {
        question: "Pouvez-vous intervenir avant une visite ou des photos immobilières ?",
        answer:
          "Oui. Choisissez « À une date précise » dans le formulaire : nous vous proposons un créneau avant cette date, selon nos disponibilités.",
      },
      {
        question: "Vous déplacez-vous pour un studio ou un deux-pièces ?",
        answer:
          "Oui. Le devis est établi à partir du nombre réel de vitres ; si un minimum d'intervention s'applique, il est indiqué clairement dans le devis.",
      },
      {
        question: "Intervenez-vous dans tout Avon, jusqu'aux maisons en bordure de forêt ?",
        answer: "Oui, dans toute la commune : du quartier de la gare aux Basses-Loges, et jusqu'aux maisons qui touchent la forêt.",
      },
      {
        question: "Une petite copropriété peut-elle avoir un passage régulier ?",
        answer:
          "Oui : portes vitrées du hall et fenêtres des paliers, tous les mois ou tous les trois mois, sur un seul devis adressé au syndic ou au conseil syndical.",
      },
    ],
  },
  {
    citycode: "77022",
    slug: "barbizon",
    name: "Barbizon",
    inName: "à Barbizon",
    postcode: "77630",
    lat: 48.445751,
    lng: 2.607752,
    metaDescription:
      "Nettoyage de vitres à Barbizon : maisons anciennes, vérandas et verrières, vitrines des galeries, hôtels et restaurants de la Grande Rue. Devis gratuit.",
    intro:
      "Village des peintres à l'orée de la forêt, Barbizon est fait de maisons anciennes, de propriétés avec jardin, de galeries, d'hôtels et de restaurants le long de sa Grande Rue.",
    highlights: [
      {
        title: "Maisons de caractère",
        text: "Fenêtres à petits bois, lucarnes, portes vitrées anciennes : elles se lavent à la main, carreau par carreau, en prenant soin des menuiseries.",
      },
      {
        title: "Galeries, hôtels et restaurants",
        text: "Vitrines et portes d'entrée doivent rester impeccables pour la clientèle : nous proposons des passages réguliers, calés si vous le souhaitez sur vos jours de fermeture.",
      },
      {
        title: "Vérandas et verrières",
        text: "Une véranda ou une verrière d'atelier se lave dedans et dehors. Envoyez une photo : la hauteur et l'accès comptent beaucoup dans le devis.",
      },
    ],
    advice:
      "En lisière de forêt, les vitres côté bois se couvrent plus vite de pollen, de feuilles et d'humidité : le passage le plus utile de l'année est celui de l'automne, après la chute des feuilles.",
    faq: [
      {
        question: "Pouvez-vous intervenir avant un vernissage ou un événement ?",
        answer:
          "Oui. Choisissez « À une date précise » et indiquez la date de l'événement : nous vous proposons un créneau avant, selon nos disponibilités.",
      },
      {
        question: "Mes fenêtres sont anciennes et fragiles : comment faites-vous ?",
        answer:
          "Nous les lavons à la main, sans produit agressif. Signalez-les dans le formulaire (option « petits carreaux ») ou dans vos précisions, nous en tenons compte.",
      },
      {
        question: "Pouvez-vous laver les vitres d'un gîte ou d'une chambre d'hôtes entre deux séjours ?",
        answer:
          "Oui. Donnez-nous vos dates d'arrivée et de départ dans les précisions : nous proposons un créneau entre deux séjours, selon nos disponibilités, ou un passage fixe pendant la saison.",
      },
      {
        question: "Lavez-vous les vitres d'une maison qui sort de travaux ?",
        answer:
          "Oui. Si les vitres portent des traces de peinture, de colle ou de ciment, cochez l'option « Après des travaux » : le supplément est compté dans le devis.",
      },
    ],
  },
  {
    citycode: "77037",
    slug: "bois-le-roi",
    name: "Bois-le-Roi",
    inName: "à Bois-le-Roi",
    postcode: "77590",
    lat: 48.472944,
    lng: 2.692431,
    metaDescription:
      "Nettoyage de vitres à Bois-le-Roi : grandes baies, vérandas, maisons à étage et fenêtres de toit, entre Seine et forêt. Extérieur seul possible. Devis gratuit.",
    intro:
      "Entre la Seine et la forêt de Fontainebleau, Bois-le-Roi est surtout fait de maisons individuelles avec jardin, souvent grandes et très vitrées.",
    highlights: [
      {
        title: "Grandes baies et vérandas",
        text: "Les maisons ouvertes sur le jardin ont beaucoup de surfaces vitrées : comptez les baies et portes-fenêtres à part, ce sont elles qui font la durée de l'intervention.",
      },
      {
        title: "Maisons à étage",
        text: "Fenêtres de l'étage, fenêtres de toit, lucarnes : indiquez la hauteur de la maison pour que nous prévoyions le bon matériel.",
      },
      {
        title: "Pollen et feuilles",
        text: "Avec la forêt et les jardins arborés tout autour, les vitres se couvrent de pollen au printemps et de traces de feuilles à l'automne.",
      },
    ],
    advice:
      "Vous lavez déjà l'intérieur vous-même ? Choisissez « Extérieur seulement » : le devis ne comptera que le côté difficile d'accès.",
    faq: [
      {
        question: "Peut-on ne faire laver que l'extérieur des vitres ?",
        answer: "Oui, choisissez « Extérieur seulement » dans le formulaire : seul ce côté est compté dans le devis.",
      },
      {
        question: "Lavez-vous aussi les vitres d'un pool house ou d'un atelier au fond du jardin ?",
        answer:
          "Oui. Ajoutez-les au nombre de fenêtres et signalez-les dans vos précisions, avec une photo si possible.",
      },
      {
        question: "Les fenêtres de l'étage ne s'ouvrent qu'en soufflet : comment faites-vous ?",
        answer:
          "Une fenêtre qui ne s'ouvre qu'en soufflet se lave par l'extérieur. Indiquez la hauteur de la maison dans le formulaire : nous prévoyons le matériel qu'il faut, ou une visite si l'accès est difficile.",
      },
      {
        question: "Intervenez-vous près de la gare et au bord de la Seine ?",
        answer: "Oui, dans toute la commune : le centre et le quartier de la gare, les maisons des bords de Seine et celles de la lisière de la forêt.",
      },
    ],
  },
  {
    citycode: "77441",
    slug: "samois-sur-seine",
    name: "Samois-sur-Seine",
    inName: "à Samois-sur-Seine",
    postcode: "77920",
    lat: 48.456111,
    lng: 2.753458,
    metaDescription:
      "Nettoyage de vitres à Samois-sur-Seine : baies tournées vers la Seine, maisons anciennes, résidences secondaires en votre absence. Devis gratuit en ligne.",
    intro:
      "Village des bords de Seine où vécut Django Reinhardt, Samois-sur-Seine aligne maisons anciennes et propriétés tournées vers le fleuve.",
    highlights: [
      {
        title: "Vitres face à la Seine",
        text: "Les grandes fenêtres et baies tournées vers l'eau sont les plus exposées : brume, humidité et pluie y laissent des traces. Ce sont elles qui méritent le plus de soin.",
      },
      {
        title: "Maisons anciennes",
        text: "Petits carreaux, lucarnes, portes vitrées : cochez les options correspondantes dans le formulaire, elles changent le temps d'intervention.",
      },
      {
        title: "Résidences secondaires",
        text: "Vous n'êtes pas sur place ? Nous convenons d'un accès (clés, voisin, gardien) avant l'intervention.",
      },
    ],
    advice:
      "Au bord de l'eau, un passage au printemps puis un autre à la fin de l'été gardent la vue dégagée toute l'année.",
    faq: [
      {
        question: "Mes baies donnent sur la Seine et sont en hauteur : pouvez-vous les nettoyer ?",
        answer:
          "Le plus souvent, oui. Envoyez une photo de la façade et indiquez la hauteur dans le formulaire : nous vous dirons si une visite est utile avant le devis.",
      },
      {
        question: "Avez-vous besoin d'un point d'eau sur place ?",
        answer:
          "Un robinet accessible, à l'intérieur ou dehors, nous facilite le travail. S'il n'y en a pas, signalez-le dans vos précisions : nous nous organisons.",
      },
      {
        question: "Faut-il être présent le jour du lavage ?",
        answer:
          "Pas forcément. Pour l'extérieur seul, un accès au jardin suffit. Pour l'intérieur, il faut quelqu'un sur place ou un accès convenu à l'avance (clés, voisin).",
      },
      {
        question: "Les traces calcaires sur mes vitres partent-elles ?",
        answer:
          "Les traces récentes partent au lavage. Les dépôts anciens, laissés par l'arrosage ou les ruissellements, demandent parfois plus de temps et un produit adapté : envoyez une photo, nous vous disons avant ce qui est possible.",
      },
    ],
  },
  {
    citycode: "77316",
    slug: "moret-loing-et-orvanne",
    name: "Moret-Loing-et-Orvanne",
    inName: "à Moret-Loing-et-Orvanne",
    postcode: "77250",
    lat: 48.356613,
    lng: 2.821065,
    metaDescription:
      "Nettoyage de vitres à Moret-Loing-et-Orvanne : centre médiéval de Moret-sur-Loing, maisons des bords du Loing, Écuelles, commerces. Devis gratuit en ligne.",
    intro:
      "Autour de la cité médiévale de Moret-sur-Loing, chère au peintre Alfred Sisley, la commune de Moret-Loing-et-Orvanne réunit aussi Écuelles et d'autres villages : centre ancien, bords du Loing, quartiers pavillonnaires.",
    highlights: [
      {
        title: "Centre médiéval",
        text: "Dans les rues étroites du centre ancien, le stationnement est parfois compliqué : indiquez-nous l'accès le plus simple, nous nous organisons.",
      },
      {
        title: "Bords du Loing",
        text: "Les maisons au bord de l'eau ont des vitres exposées à l'humidité : un nettoyage régulier évite que les traces ne s'incrustent.",
      },
      {
        title: "Commerces et restaurants",
        text: "Vitrines, portes d'entrée, vérandas de restaurant : passage ponctuel avant la belle saison ou rythme régulier, à convenir ensemble.",
      },
    ],
    advice:
      "Vous avez aussi un local ou un commerce dans la commune ? Réunissez-le avec la maison dans une même demande : un seul déplacement, un seul créneau, et un devis qui détaille chaque ligne.",
    faq: [
      {
        question: "Intervenez-vous à Écuelles et dans les autres villages de la commune ?",
        answer:
          "Oui, toute la commune de Moret-Loing-et-Orvanne est dans notre zone : Moret-sur-Loing, Écuelles, Veneux-les-Sablons, Épisy et Montarlot. Indiquez votre code postal et le nom du village dans le formulaire.",
      },
      {
        question: "J'habite près de Moret, mais dans une autre commune : intervenez-vous ?",
        answer:
          "Indiquez votre code postal dans le formulaire : nous vous confirmons rapidement si votre adresse est dans notre zone.",
      },
      {
        question: "Les fenêtres à petits carreaux du centre ancien coûtent-elles plus cher ?",
        answer:
          "Un peu, car chaque carreau se lave à part. Cochez l'option « petits carreaux » dans le formulaire : le supplément est compté dans le devis et indiqué sur notre page Tarifs.",
      },
    ],
  },
  {
    citycode: "77463",
    slug: "thomery",
    name: "Thomery",
    inName: "à Thomery",
    postcode: "77810",
    lat: 48.402334,
    lng: 2.781486,
    metaDescription:
      "Nettoyage de vitres à Thomery : maisons des bords de Seine, demeures anciennes près des murs à chasselas, baies et vérandas. Devis gratuit en ligne.",
    intro:
      "Au bord de la Seine, à l'est de la forêt de Fontainebleau, Thomery est connue pour ses murs à chasselas et pour le hameau de By, où vécut Rosa Bonheur. Nous y lavons les vitres des maisons anciennes, des pavillons et des propriétés tournées vers le fleuve.",
    highlights: [
      {
        title: "Maisons des bords de Seine",
        text: "Les fenêtres tournées vers l'eau prennent la brume et l'humidité du matin : les traces s'y forment plus vite qu'ailleurs, surtout à l'automne.",
      },
      {
        title: "Demeures anciennes",
        text: "Portes vitrées, fenêtres à petits bois et lucarnes se lavent à la main, en faisant attention aux menuiseries d'origine.",
      },
      {
        title: "Jardins clos et vérandas",
        text: "Beaucoup de maisons s'ouvrent sur un jardin entouré de murs : baies, portes-fenêtres et véranda font l'essentiel du travail, et du devis.",
      },
    ],
    advice:
      "Si vos fenêtres côté Seine se ternissent plus vite que les autres, faites-les laver seules entre deux grands passages : le devis ne compte que les vitres que vous indiquez.",
    faq: [
      {
        question: "Intervenez-vous dans le hameau de By ?",
        answer: "Oui, By fait partie de Thomery et de notre zone. Indiquez simplement votre adresse dans le formulaire.",
      },
      {
        question: "Peut-on ne faire laver que quelques fenêtres ?",
        answer: "Oui. Indiquez seulement les vitres à laver : le devis ne compte qu'elles, avec le minimum par passage s'il s'applique.",
      },
    ],
  },
  {
    citycode: "77048",
    slug: "bourron-marlotte",
    name: "Bourron-Marlotte",
    inName: "à Bourron-Marlotte",
    postcode: "77780",
    lat: 48.342972,
    lng: 2.705747,
    metaDescription:
      "Nettoyage de vitres à Bourron-Marlotte : maisons de caractère, villas en lisière de forêt, vérandas et grandes baies vitrées. Devis gratuit en ligne.",
    intro:
      "Au sud de la forêt de Fontainebleau, Bourron-Marlotte a attiré de nombreux peintres et écrivains au XIXe siècle. Le village garde son château, ses maisons de caractère et de grandes propriétés en lisière des bois.",
    highlights: [
      {
        title: "Villas et maisons de caractère",
        text: "Grandes fenêtres, portes-fenêtres sur la terrasse, lucarnes : ces maisons ont beaucoup de vitres différentes. Quelques photos suffisent souvent pour un devis juste.",
      },
      {
        title: "En lisière de forêt",
        text: "Sous les chênes et les pins, les vitres reçoivent aiguilles, pollen et gouttes de résine : elles demandent un lavage plus soigné qu'une simple poussière.",
      },
      {
        title: "Vérandas et ateliers",
        text: "Une véranda ou un ancien atelier vitré se lave dedans et dehors : envoyez une photo d'ensemble avec votre demande.",
      },
    ],
    advice:
      "Sous de grands pins, ne laissez pas la résine durcir sur les vitres : elle s'enlève bien plus facilement dans les semaines qui suivent les fortes chaleurs qu'à l'hiver suivant.",
    faq: [
      {
        question: "Intervenez-vous côté Bourron comme côté Marlotte ?",
        answer: "Oui, dans toute la commune, des rues du bourg aux maisons en bordure de forêt.",
      },
      {
        question: "Combien de passages par an pour une maison en lisière de forêt ?",
        answer:
          "Deux au minimum : le premier après la floraison, à la fin du printemps, le second à l'automne. La formule « 2 fois par an » évite d'avoir à y penser.",
      },
    ],
  },
  {
    citycode: "77533",
    slug: "vulaines-sur-seine",
    name: "Vulaines-sur-Seine",
    inName: "à Vulaines-sur-Seine",
    postcode: "77870",
    lat: 48.433111,
    lng: 2.764486,
    metaDescription:
      "Nettoyage de vitres à Vulaines-sur-Seine : maisons des bords de Seine, pavillons et grandes baies face au fleuve. Passage unique ou régulier, devis gratuit.",
    intro:
      "Face à la forêt de Fontainebleau, de l'autre côté de la Seine, Vulaines-sur-Seine est le village où Stéphane Mallarmé passait ses étés. Maisons anciennes, pavillons récents et propriétés en bord de fleuve s'y côtoient.",
    highlights: [
      {
        title: "Vue sur la Seine",
        text: "Les baies tournées vers le fleuve sont les vitres qu'on regarde le plus, et celles que l'humidité ternit le plus vite : elles valent un passage à part si besoin.",
      },
      {
        title: "Pavillons récents",
        text: "Fenêtres en PVC ou en aluminium, baies coulissantes : des vitres simples à laver, et un devis facile à faire en ligne en comptant ses fenêtres.",
      },
      {
        title: "Maisons anciennes",
        text: "Fenêtres à petits bois et portes vitrées d'origine se lavent à la main, carreau par carreau : signalez-les avec l'option « petits carreaux ».",
      },
    ],
    advice:
      "Les jours de grand soleil, les vitres plein sud sèchent trop vite et gardent des marques : si vous les rafraîchissez vous-même entre deux passages, faites-le le matin ou par temps couvert.",
    faq: [
      {
        question: "Pouvez-vous laver les vitres avant notre arrivée pour l'été ?",
        answer:
          "Oui. Choisissez « À une date précise » dans le formulaire et indiquez votre date d'arrivée : nous proposons un créneau juste avant, selon nos disponibilités.",
      },
      {
        question: "Lavez-vous aussi une véranda tournée vers la Seine ?",
        answer: "Oui, au forfait, à l'intérieur comme à l'extérieur. Cochez « Une véranda » dans le formulaire, en plus de vos fenêtres.",
      },
    ],
  },
  {
    citycode: "77226",
    slug: "hericy",
    name: "Héricy",
    inName: "à Héricy",
    postcode: "77850",
    lat: 48.446963,
    lng: 2.779395,
    metaDescription:
      "Nettoyage de vitres à Héricy : maisons au bord de la Seine, vieux bourg, propriétés avec jardin, baies et vérandas. Une ou deux fois par an, devis gratuit.",
    intro:
      "Au bord de la Seine, à quelques minutes de Fontainebleau, Héricy réunit un vieux bourg, des maisons tournées vers l'eau et des propriétés avec grand jardin. Nous y lavons les vitres des particuliers, une fois ou deux fois par an.",
    highlights: [
      {
        title: "Le vieux bourg",
        text: "Maisons de pierre, fenêtres à petits bois et portes vitrées anciennes : un lavage à la main, attentif aux menuiseries.",
      },
      {
        title: "Maisons tournées vers l'eau",
        text: "Près du fleuve, l'humidité du matin laisse un voile sur les vitres : un rythme de deux passages par an les garde nettes.",
      },
      {
        title: "Grandes propriétés",
        text: "Beaucoup de vitres, parfois sur plusieurs bâtiments : comptez-les par type dans le formulaire, le devis détaille chaque ligne.",
      },
    ],
    advice:
      "Sur une grande propriété, faites laver d'abord les vitres que vous voyez le plus (pièces de vie, baies sur le jardin) et le reste une fois par an : le budget suit vos priorités.",
    faq: [
      {
        question: "Lavez-vous les vitres d'une dépendance ou d'une maison d'amis ?",
        answer: "Oui. Ajoutez ses vitres à celles de la maison dans la même demande et précisez-le : tout se fait dans le même passage.",
      },
      {
        question: "Proposez-vous un passage deux fois par an, sans avoir à rappeler ?",
        answer: "Oui, avec la formule « 2 fois par an » : nous convenons des dates avec vous, sans engagement de durée.",
      },
    ],
  },
  {
    citycode: "77442",
    slug: "samoreau",
    name: "Samoreau",
    inName: "à Samoreau",
    postcode: "77210",
    lat: 48.421792,
    lng: 2.758701,
    metaDescription:
      "Nettoyage de vitres à Samoreau : maisons du bourg, pavillons, baies et vérandas au bord de la Seine, à deux pas d'Avon et de Fontainebleau. Devis gratuit.",
    intro:
      "Au bord de la Seine, à deux pas d'Avon et de Fontainebleau, Samoreau est un village résidentiel : maisons anciennes du bourg, pavillons et propriétés avec jardin.",
    highlights: [
      {
        title: "Pavillons et maisons familiales",
        text: "Fenêtres, portes-fenêtres et une ou deux baies : le devis se fait en deux minutes en comptant ses vitres, sans visite.",
      },
      {
        title: "Maisons du bourg",
        text: "Les maisons anciennes ont souvent des fenêtres à petits bois : l'option « petits carreaux » du formulaire en tient compte dans le devis.",
      },
      {
        title: "Près de la Seine",
        text: "Les vitres tournées vers le fleuve prennent plus d'humidité : ce sont elles qui marquent en premier.",
      },
    ],
    advice:
      "Avant une fête ou des invités, demandez votre devis deux ou trois semaines à l'avance : vous choisirez plus facilement le créneau qui vous arrange.",
    faq: [
      {
        question: "Intervenez-vous à Samoreau aussi vite qu'à Avon ?",
        answer: "Oui, Samoreau est voisine d'Avon et au cœur de notre zone : les délais sont les mêmes.",
      },
      {
        question: "Peut-on faire laver seulement l'intérieur des vitres ?",
        answer: "Oui, choisissez « Intérieur seulement » dans le formulaire : seul ce côté est compté dans le devis.",
      },
    ],
  },
  {
    citycode: "77069",
    slug: "chailly-en-biere",
    name: "Chailly-en-Bière",
    inName: "à Chailly-en-Bière",
    postcode: "77930",
    lat: 48.467167,
    lng: 2.60924,
    metaDescription:
      "Nettoyage de vitres à Chailly-en-Bière : anciennes fermes rénovées, maisons en lisière de forêt, verrières et vérandas. Devis gratuit en ligne, sans engagement.",
    intro:
      "Entre la plaine de Bière et la forêt de Fontainebleau, voisine de Barbizon, Chailly-en-Bière a inspiré Monet. Le village mêle anciennes fermes rénovées, maisons de caractère et maisons récentes avec jardin.",
    highlights: [
      {
        title: "Anciennes fermes rénovées",
        text: "Grandes baies percées dans les murs de pierre, verrières, portes de grange vitrées : des surfaces inhabituelles, que nous chiffrons d'après vos photos.",
      },
      {
        title: "Côté plaine",
        text: "Au moment des moissons et des labours, la poussière des champs se dépose sur les vitres exposées au vent : un passage à la fin de l'été leur rend leur éclat.",
      },
      {
        title: "Côté forêt",
        text: "Près des bois, l'humidité et les feuilles marquent davantage les vitres à l'ombre : elles demandent un lavage plus attentif.",
      },
    ],
    advice:
      "Si votre maison donne sur les champs, attendez la fin des moissons pour faire laver les vitres côté plaine : la poussière soulevée par les machines les salirait aussitôt.",
    faq: [
      {
        question: "Pouvez-vous laver une verrière ou une porte de grange vitrée ?",
        answer:
          "Oui. Joignez une photo d'ensemble à votre demande : selon la hauteur et l'accès, nous chiffrons sur photo ou proposons de passer voir avant.",
      },
      {
        question: "Intervenez-vous dans les maisons isolées de la plaine ?",
        answer: "Oui, dans toute la commune, du bourg aux maisons isolées entre les champs, tant qu'on peut y accéder en voiture avec le matériel.",
      },
    ],
  },
];

export function communeBySlug(slug: string): CommuneContent | null {
  return COMMUNES.find((c) => c.slug === slug) ?? null;
}

export function communeByCode(citycode: string): CommuneContent | null {
  return COMMUNES.find((c) => c.citycode === citycode) ?? null;
}
