import { describe, expect, it } from "vitest";
import { CALL_MESSAGES, CALL_OBJECTIONS, CALL_SCRIPT, fillScript } from "@/content/call-script";
import type { PricingConfig, StoredWindowGrid, WindowGrid, WindowPricingInput } from "@/lib/pricing";
import { callPrice, callSlots, callVars, firstSlotDay, spokenSlot, suggestCallSlots, windowRecap, type CallFacts } from "./call-sheet";

const GRID: WindowGrid = {
  articles: { fenetres: { prixCents: 1000, minutes: 8 }, portesFenetres: { prixCents: 1500, minutes: 12 }, baies: { prixCents: 2500, minutes: 18 }, fenetresToit: null, vitrines: null, portesVitrees: null, entrees: null },
  cotesBp: { les_deux: 10_000, exterieur: 6000, interieur: 5000 },
  salissureBp: { leger: 10_000, standard: 10_000, tres_sale: 12_500 },
  petitsCarreauxBp: 5000,
  encadrementsBp: 2000,
  veranda: null,
  hauteurBp: { plain_pied: 0, un_etage: 2000, plusieurs_etages: null },
  etageSansAscenseur: { aPartirDe: 3, parEtageCents: 500 },
  frequenceRemiseBp: { une_fois: 0, semestriel: 500, trimestriel: 1000, mensuel: 1500 },
  visiteAuDelaDeVitres: null,
  remiseDesLe2ePassage: true,
};
const STORED: StoredWindowGrid = { grid: GRID, minimumCents: 9000 };
const CONFIG: PricingConfig = {
  tvaMode: "franchise",
  tauxTvaParticulierBp: 1000,
  tauxTvaProBp: 2000,
  plancherHoraireCents: 2600,
  seuilDeuxAgentsMinutes: 240,
  sap: { actif: false, numeroDeclaration: "" },
  travelFees: { tranches: [] },
};
/** Maison à un étage : 8 fenêtres, 2 portes-fenêtres, 1 baie = 135 € + 20 % = 162 €. */
const HOUSE: WindowPricingInput = {
  service: "vitres",
  clientType: "particulier",
  details: { lieu: "maison", quantites: { fenetres: 8, portesFenetres: 2, baies: 1 }, cotes: "les_deux", hauteur: "un_etage", options: [] },
  soilingLevel: "standard",
  floor: null,
  hasElevator: null,
  distanceKm: 5,
};
const FACTS: CallFacts = {
  recap: "une maison avec un étage, avec 8 fenêtres, 2 portes-fenêtres et 1 baie vitrée. À laver à l'intérieur et à l'extérieur",
  assistant: "Léa",
  company: "Albâtre",
  companyPhone: "01 99 00 00 00",
  firstName: "Camille",
  lastName: "Durand",
  commune: "Melun",
  place: "maison",
  minimum: "90 €",
  regularDiscount: "15 %",
  discountScope: "dès le 2e passage",
  formula: { name: "Quatre saisons", rhythm: "1 passage tous les 3 mois", discount: "10 %" },
  guarantee: true,
  weekend: true,
  insured: false,
  taxCredit: false,
  cooperative: null,
  advance: false,
};

describe("prix à annoncer pendant l'appel", () => {
  it("vient du moteur de prix : passage unique, offre de bienvenue, passages suivants", () => {
    expect(callPrice(HOUSE, STORED, CONFIG)).toMatchObject({ kind: "prix", total: "162 €", withoutOffer: null, following: null, vatFree: true, taxLabel: null });
    // Offre de bienvenue −20 % : 162 € − 32,40 € = 129,60 → 130 € ; sans l'offre : 162 €.
    const welcome = callPrice({ ...HOUSE, welcomeOffer: { remiseBp: 2000, libelle: "Offre de bienvenue" } }, STORED, CONFIG);
    expect(welcome).toMatchObject({ kind: "prix", total: "130 €", withoutOffer: "162 €" });
    // Tous les 3 mois, remise dès le 2e passage : 1er à 162 €, suivants à 146 €.
    const regular = callPrice({ ...HOUSE, details: { ...HOUSE.details, frequence: "trimestriel" } }, STORED, CONFIG);
    expect(regular).toMatchObject({ kind: "prix", total: "162 €", following: "146 €" });
    // TVA facturée : le prix dit est TTC.
    expect(callPrice(HOUSE, STORED, { ...CONFIG, tvaMode: "assujetti" })).toMatchObject({ total: "178,20 €", vatFree: false, taxLabel: "TTC" });
  });

  it("aucun montant quand le moteur ne chiffre pas : visite, prestation hors moteur, grille absente", () => {
    const tall = callPrice({ ...HOUSE, details: { ...HOUSE.details, hauteur: "plusieurs_etages" } }, STORED, CONFIG);
    expect(tall.kind).toBe("visite");
    if (tall.kind === "visite") expect(tall.reasons[0]).toContain("sur visite");
    expect(callPrice(null, STORED, CONFIG)).toEqual({ kind: "hors_moteur" });
    expect(callPrice(HOUSE, null, CONFIG).kind).toBe("visite");
  });
});

describe("créneaux à proposer", () => {
  const TZ = "Europe/Paris";
  // Mercredi 9 décembre 2026 : les 7 jours suivants vont du jeudi 10 au mercredi 16.
  const base = { today: "2026-12-09", days: 7, timeZone: TZ, commune: "Melun" };
  const at = (iso: string) => new Date(iso);

  it("jamais le jour même ; week-end seulement s'il est annoncé", () => {
    const week = callSlots({ ...base, weekend: false, items: [] });
    expect([...new Set(week.map((s) => s.date))]).toEqual(["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(week[0]).toMatchObject({ half: "matin", dayLabel: "jeudi 10 décembre", start: "09:00", end: "12:00", busy: 0, sameArea: false });
    const all = callSlots({ ...base, weekend: true, items: [] });
    expect([...new Set(all.map((s) => s.date))]).toHaveLength(7);
    expect(all.filter((s) => s.date === "2026-12-12")).toHaveLength(2);
  });

  it("aucun créneau avant la date des premières interventions ; une date passée ne change rien", () => {
    // Premières interventions le vendredi 1er janvier 2027 : 7 jours à partir de ce jour-là.
    const january = callSlots({ ...base, weekend: false, items: [], notBefore: "2027-01-01" });
    expect([...new Set(january.map((s) => s.date))]).toEqual(["2027-01-01", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07"]);
    expect(january[0].dayLabel).toBe("vendredi 1 janvier");
    expect(firstSlotDay("2026-12-09", "2027-01-01")).toBe("2027-01-01");
    // Date passée, du jour ou absente : dès demain, comme avant.
    for (const notBefore of ["2026-12-01", "2026-12-09", "2026-12-10", null]) {
      expect(firstSlotDay("2026-12-09", notBefore)).toBe("2026-12-10");
      expect(callSlots({ ...base, weekend: false, items: [], notBefore })[0].date).toBe("2026-12-10");
    }
  });

  it("compte ce qui est déjà noté, repère les tournées dans la commune, propose deux jours différents", () => {
    const items = [
      // Jeudi matin déjà pris (heure de Paris : 10 h–11 h = 9 h–10 h UTC en hiver).
      { startsAt: at("2026-12-10T09:00:00Z"), endsAt: at("2026-12-10T10:00:00Z"), place: "Fontainebleau" },
      // Lundi après-midi : intervention à Melun (accents et casse ignorés).
      { startsAt: at("2026-12-14T14:00:00Z"), endsAt: at("2026-12-14T15:30:00Z"), place: "12 rue des Lilas, MELUN" },
    ];
    const slots = callSlots({ ...base, weekend: false, items });
    expect(slots.find((s) => s.date === "2026-12-10" && s.half === "matin")?.busy).toBe(1);
    expect(slots.find((s) => s.date === "2026-12-10" && s.half === "apres_midi")).toMatchObject({ busy: 0, sameArea: false });
    expect(slots.filter((s) => s.date === "2026-12-14").map((s) => [s.half, s.busy, s.sameArea])).toEqual([
      ["matin", 0, true],
      ["apres_midi", 1, true],
    ]);
    // D'abord le jour où l'équipe est déjà à Melun, puis le créneau libre le plus proche d'un autre jour.
    const suggested = suggestCallSlots(slots);
    expect(suggested.map((s) => [s.date, s.half])).toEqual([
      ["2026-12-14", "matin"],
      ["2026-12-10", "apres_midi"],
    ]);
    expect(spokenSlot(suggested[0])).toBe("lundi 14 décembre, le matin");
    expect(suggestCallSlots(slots.map((s) => ({ ...s, busy: 1 })))).toEqual([]);
  });
});

describe("relecture de la demande", () => {
  const none = { hints: {}, quantity: null, soilingKnown: false };

  it("formulaire détaillé : la demande est relue, rien n'est redemandé", () => {
    const recap = windowRecap({
      ...none,
      details: {
        lieu: "maison",
        quantites: { fenetres: 1, baies: 1, portesFenetres: 0 },
        cotes: "les_deux",
        hauteur: "plain_pied",
        options: ["veranda", "petitsCarreaux"],
        veranda: "parois",
        frequence: "mensuel",
        dernierNettoyage: "moins_6_mois",
      },
      soilingKnown: true,
    });
    expect(recap.text).toBe(
      "une maison de plain-pied, avec 1 fenêtre et 1 baie vitrée, plus des fenêtres à petits carreaux et une véranda, sans le toit. À laver à l'intérieur et à l'extérieur, un passage tous les mois et le dernier lavage date de moins de six mois",
    );
    expect(recap.missing).toEqual([]);
    const said = fillScript(CALL_SCRIPT.vitres.confirm, { recapitulatif: recap.text });
    expect(said).toBe(`Parfait. J'ai votre demande sous les yeux : ${recap.text}. C'est bien ça ?`);
  });

  it("seulement ce qui manque : côtés, hauteur, toit de la véranda, état, rythme", () => {
    const recap = windowRecap({ ...none, details: { lieu: "maison", quantites: { fenetres: 6 }, options: ["veranda"] } });
    expect(recap.text).toBe("une maison, avec 6 fenêtres, plus une véranda");
    expect(recap.missing).toEqual(["cotes", "hauteur", "veranda", "etat", "rythme"]);
    // Appartement : pas de question sur la hauteur ; véranda seule : pas de question sur le nombre.
    const flat = windowRecap({ ...none, details: { lieu: "appartement", quantites: {}, cotes: "les_deux", options: ["veranda"], veranda: "toit", frequence: "une_fois", dernierNettoyage: "plus_1_an" } });
    expect(flat.text).toBe("un appartement, avec une véranda, toit compris, jusqu'à 20 m². À laver à l'intérieur et à l'extérieur, un seul passage et le dernier lavage date de plus d'un an");
    expect(flat.missing).toEqual([]);
  });

  it("formulaire court (Meta) : lieu, total et rythme relus, le reste demandé ; rien du tout : toutes les questions", () => {
    const meta = windowRecap({ details: null, hints: { lieu: "maison", frequence: "trimestriel" }, quantity: 11, soilingKnown: false });
    expect(meta.text).toBe("une maison, avec environ 11 vitres. Un passage tous les trois mois");
    expect(meta.missing).toEqual(["detail", "cotes", "hauteur", "etat"]);
    expect(windowRecap({ ...none, details: null })).toEqual({ text: null, missing: ["nombre", "cotes", "hauteur", "etat", "rythme"] });
  });
});

describe("script rempli", () => {
  const price = callPrice({ ...HOUSE, welcomeOffer: { remiseBp: 2000, libelle: "Offre de bienvenue" } }, STORED, CONFIG);
  const slots = callSlots({ today: "2026-12-09", days: 7, weekend: false, timeZone: "Europe/Paris", commune: "Melun", items: [] });
  const vars = callVars(FACTS, price, suggestCallSlots(slots), null);

  it("accroche, prix et créneaux avec les données de la demande ; aucune accolade ne reste", () => {
    expect(fillScript(CALL_SCRIPT.accroche.say, vars)).toBe(
      "Bonjour, je suis bien avec Camille Durand ? C'est Léa d'Albâtre. Vous nous avez demandé un devis pour vos vitres à Melun : je vous appelle pour confirmer votre demande et vous donner le prix. Vous avez deux minutes ?",
    );
    const said = fillScript(CALL_SCRIPT.prix.say, vars);
    expect(said).toContain("un forfait de 130 €, au lieu de 162 €, grâce à notre offre de bienvenue");
    expect(said).toContain("sans TVA à ajouter");
    expect(said).toContain("garantie zéro trace");
    expect(fillScript(CALL_SCRIPT.prix.regular, vars)).toContain("la formule Quatre saisons, 1 passage tous les 3 mois. Vous avez 10 % de remise dès le 2e passage,");
    expect(fillScript(CALL_SCRIPT.creneau.say, vars)).toContain("du côté de Melun jeudi 10 décembre, le matin ou vendredi 11 décembre, le matin.");
    const everything = [
      ...Object.values(CALL_SCRIPT).flatMap((step) => Object.values(step).filter((v): v is string => typeof v === "string")),
      ...CALL_SCRIPT.vitres.questions.map((q) => q.ask),
      ...CALL_OBJECTIONS.filter((o) => !o.needs || vars[o.needs]).flatMap((o) => [o.question, o.answer]),
      ...CALL_MESSAGES.map((m) => m.text),
    ].map((t) => fillScript(t, vars));
    for (const text of everything) expect(text).not.toMatch(/[{}\[\]]/);
  });

  it("données manquantes : phrases de repli, rien d'inventé", () => {
    const bare = callVars({ ...FACTS, formula: null, assistant: null, firstName: null, lastName: null, commune: null, guarantee: false, regularDiscount: null }, { kind: "hors_moteur" }, [], null);
    expect(fillScript(CALL_SCRIPT.accroche.say, bare)).toContain("Bonjour ! C'est [votre prénom] d'Albâtre. Vous nous avez demandé un devis pour vos vitres : je vous appelle pour confirmer");
    expect(fillScript(CALL_SCRIPT.creneau.say, bare)).toBe("Nous regroupons nos passages par secteur dans les prochains jours. Qu'est-ce qui vous arrange le mieux ?");
    expect(fillScript(CALL_MESSAGES[2].text, bare)).not.toContain("Forfait");
    expect(fillScript(CALL_OBJECTIONS[1].answer, bare)).not.toContain("remise");
    // Jamais de promesse sur la personne qui viendra.
    for (const text of [...Object.values(CALL_SCRIPT).flatMap((s) => Object.values(s).filter((v): v is string => typeof v === "string")), ...CALL_MESSAGES.map((m) => m.text)]) {
      expect(text).not.toMatch(/même personne|seul interlocuteur/i);
    }
  });

  it("crédit d'impôt : prix complet d'abord, puis le reste à charge calculé par le moteur", () => {
    const sap: PricingConfig = { ...CONFIG, sap: { actif: true, numeroDeclaration: "SAP123456789", cooperative: { nom: "Coop Exemple", tauxTvaBp: 1000 } } };
    const sapFacts: CallFacts = { ...FACTS, taxCredit: true, cooperative: "Coop Exemple", advance: true };
    // 162 € HT + TVA de la coopérative à 10 % = 178,20 € TTC ; crédit d'impôt 50 % : 89,10 € à charge.
    const sapPrice = callPrice(HOUSE, STORED, sap);
    expect(sapPrice).toMatchObject({ kind: "prix", total: "178,20 €", afterTaxCredit: "89,10 €" });
    const v = callVars(sapFacts, sapPrice, [], null);
    const said = fillScript(CALL_SCRIPT.prix.say, v);
    expect(said).toContain("un forfait de 178,20 € TTC, produits et matériel compris. Comme c'est pour votre logement, l'État vous en rend la moitié en crédit d'impôt : il vous reste 89,10 € à votre charge. Et avec l'avance immédiate de l'Urssaf, vous ne réglez que cette moitié");
    expect(said.indexOf("178,20 €")).toBeLessThan(said.indexOf("89,10 €"));
    const credit = CALL_OBJECTIONS.find((o) => o.question.includes("crédit d'impôt"));
    expect(fillScript(credit?.answer ?? "", v)).toContain("La facture vient de la coopérative Coop Exemple");
    expect(fillScript(CALL_MESSAGES[2].text, v)).toContain("Forfait : 178,20 € TTC. Après le crédit d'impôt, il vous reste 89,10 € à charge.");
    for (const o of CALL_OBJECTIONS.filter((x) => !x.needs || v[x.needs])) expect(fillScript(`${o.question} ${o.answer}`, v)).not.toMatch(/[{}\[\]]/);

    // Professionnel ou fin de chantier : aucun crédit d'impôt annoncé, même réglage actif.
    const pro = callVars(sapFacts, callPrice({ ...HOUSE, clientType: "pro" }, STORED, sap), [], null);
    expect(fillScript(CALL_SCRIPT.prix.say, pro)).not.toMatch(/crédit d'impôt|avance immédiate/);
    const works = callPrice({ ...HOUSE, details: { ...HOUSE.details, options: ["finDeChantier"] } }, STORED, sap);
    expect(works).toMatchObject({ kind: "prix", afterTaxCredit: null });
    // Sans crédit d'impôt : pas de coopérative ni de moyens de paiement inventés.
    const none = callVars(FACTS, price, [], null);
    expect(fillScript(credit?.answer ?? "", none)).toBe("Pas pour le moment : le prix annoncé est le prix final.");
    expect(CALL_OBJECTIONS.filter((o) => !o.needs || none[o.needs]).some((o) => o.question.includes("Comment on règle"))).toBe(false);
  });

  it("rendez-vous noté : repris dans la conclusion et le message de confirmation", () => {
    const booked = callVars(FACTS, price, [], "le 14 décembre 2026 à 09:00");
    expect(fillScript(CALL_SCRIPT.cloture.say, booked)).toBe("Parfait, je note le 14 décembre 2026 à 09:00. Vous recevez le récapitulatif par écrit. Merci beaucoup, très bonne journée !");
    expect(fillScript(CALL_MESSAGES[2].text, booked)).toContain("Comme convenu, nous passons le 14 décembre 2026 à 09:00. Forfait : 130 €, sans TVA à ajouter.");
  });
});
