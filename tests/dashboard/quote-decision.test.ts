import { describe, expect, it } from "vitest";
import { readLinesFromForm, type EditableLine } from "@/lib/dashboard/quote-decision";
import { centsToInputText, parseSignedEurosToCents } from "@/lib/pricing/money";

const ORIGINAL: EditableLine[] = [
  { label: "Fenêtres (deux côtés)", amountCents: 6000, code: "fenetres", quantity: 6, unitPriceCents: 1000 },
  { label: "Remise passage régulier", amountCents: -600, code: "remise", quantity: null, unitPriceCents: null },
  { label: "Déplacement", amountCents: 900, code: "deplacement", quantity: null, unitPriceCents: null },
];

function form(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

describe("montants saisis", () => {
  it.each([
    ["12,50", 1250],
    ["-6", -600],
    ["−6,00", -600],
    ["1 234,56", 123456],
    ["12.5 €", 1250],
    ["abc", null],
    ["", null],
  ])("« %s » → %s", (text, cents) => {
    expect(parseSignedEurosToCents(text)).toBe(cents);
  });

  it("aller-retour avec le champ de saisie", () => {
    for (const cents of [0, 5, 1250, -600, 123456]) expect(parseSignedEurosToCents(centsToInputText(cents))).toBe(cents);
  });
});

describe("lignes du formulaire « Modifier »", () => {
  it("garde le détail d'une ligne inchangée, l'efface si le montant change, retire et ajoute", () => {
    const result = readLinesFromForm(
      form({
        ligne_0_origine: "0", ligne_0_libelle: "Fenêtres (deux côtés)", ligne_0_montant: "60,00",
        ligne_1_origine: "1", ligne_1_libelle: "Remise passage régulier", ligne_1_montant: "-6,00", ligne_1_supprimer: "on",
        ligne_2_origine: "2", ligne_2_libelle: "Déplacement", ligne_2_montant: "12,00",
        ligne_3_origine: "", ligne_3_libelle: "Vélux difficile d'accès", ligne_3_montant: "15",
        ligne_4_origine: "", ligne_4_libelle: "", ligne_4_montant: "",
      }),
      ORIGINAL,
    );
    expect(result).toEqual({
      lines: [
        { label: "Fenêtres (deux côtés)", amountCents: 6000, code: "fenetres", quantity: 6, unitPriceCents: 1000 },
        { label: "Déplacement", amountCents: 1200, code: "deplacement", quantity: null, unitPriceCents: null },
        { label: "Vélux difficile d'accès", amountCents: 1500, code: null, quantity: null, unitPriceCents: null },
      ],
    });
  });

  it("montant illisible ou libellé manquant : message clair", () => {
    expect(readLinesFromForm(form({ ligne_0_origine: "0", ligne_0_libelle: "Fenêtres", ligne_0_montant: "soixante" }), ORIGINAL)).toEqual({
      error: "Ligne 1 : montant illisible (exemple : 12,50).",
    });
    expect(readLinesFromForm(form({ ligne_3_origine: "", ligne_3_libelle: "", ligne_3_montant: "15" }), ORIGINAL)).toEqual({
      error: "Ligne 4 : libellé manquant.",
    });
  });
});
