import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@/db/testing";
import { templates } from "@/db/schema";
import { SERVICES } from "@/lib/domain";
import { ensureAiDisclosure } from "./disclosure";
import { extractTemplateVariables, renderTemplate } from "./render";
import { DEFAULT_TEMPLATES, EMAIL_ONLY_TEMPLATE_KEYS, seedDefaultTemplates, TEMPLATE_KEYS, TEMPLATE_VARIABLES } from "./templates";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

const LONGEST_SERVICE = Object.values(SERVICES)
  .map((s) => s.label)
  .sort((a, b) => b.length - a.length)[0];

/** Valeurs « pire cas » pour mesurer la longueur des SMS. */
const WORST_CASE = {
  prenom: "Marie-Christine",
  nom_societe: "Nettoyage Pro Melun Services", // 28 caractères
  service: LONGEST_SERVICE,
  // Lien réaliste : jeton signé (charge utile avec un UUID + signature) ≈ 150 caractères au total.
  lien_formulaire: `https://app.exemple-nettoyage.fr/completer/${"x".repeat(107)}`,
  telephone_societe: "01 64 00 00 00",
  lien_desinscription: "https://app.exemple-nettoyage.fr/desinscription?t=eyJwIjoiZGVzaW5zY3JpcHRpb24ifQ.abc.def",
  numero_devis: "D2026-0001",
  lien_avis: "https://g.page/r/CQx1234567890abcdEBM/review",
  message_devis: "Nous vous remercions de votre demande et vous prions de trouver ci-joint notre devis.",
  nom_entreprise: "Cabinet Exemple Gestion Immobilière",
  accroche: "D'après le registre national des copropriétés, votre cabinet gère 12 copropriétés dans notre secteur.",
  signature: "Marie-Christine Durand",
  lien_site: "https://www.exemple-nettoyage.fr",
};

describe("modèles par défaut", () => {
  it("chaque clé existe en email ET en SMS, sauf les modèles « email seulement » (pièce jointe)", () => {
    for (const key of TEMPLATE_KEYS) {
      const expected = EMAIL_ONLY_TEMPLATE_KEYS.includes(key) ? ["email"] : ["email", "sms"];
      expect(DEFAULT_TEMPLATES.filter((x) => x.key === key).map((x) => x.channel).sort()).toEqual(expected);
    }
    expect(DEFAULT_TEMPLATES).toHaveLength(TEMPLATE_KEYS.length * 2 - EMAIL_ONLY_TEMPLATE_KEYS.length);
  });

  it("commencent par « Assistant automatique de {{nom_societe}} »", () => {
    for (const tpl of DEFAULT_TEMPLATES) {
      expect(tpl.body.startsWith("Assistant automatique de {{nom_societe}}"), `${tpl.key}/${tpl.channel}`).toBe(true);
      const rendered = renderTemplate(tpl.body, WORST_CASE, tpl.variables);
      // Déjà conforme : le garde-fou n'ajoute rien.
      expect(ensureAiDisclosure(rendered, WORST_CASE.nom_societe)).toBe(rendered);
    }
  });

  it("n'utilisent que des variables autorisées et déclarées", () => {
    for (const tpl of DEFAULT_TEMPLATES) {
      for (const v of tpl.variables) expect(TEMPLATE_VARIABLES).toContain(v);
      const used = [...extractTemplateVariables(tpl.body), ...extractTemplateVariables(tpl.subject ?? "")];
      for (const v of used) expect(tpl.variables, `${tpl.key}/${tpl.channel}: ${v}`).toContain(v);
    }
  });

  it("le complément et sa relance contiennent le lien du mini-formulaire", () => {
    for (const tpl of DEFAULT_TEMPLATES.filter((x) => x.key === "complement_infos" || x.key === "relance_complement")) {
      expect(tpl.body).toContain("{{lien_formulaire}}");
    }
  });

  it("SMS de moins de 300 caractères une fois rendus (pire cas)", () => {
    for (const tpl of DEFAULT_TEMPLATES.filter((x) => x.channel === "sms")) {
      const rendered = renderTemplate(tpl.body, WORST_CASE, tpl.variables);
      expect(rendered.length, `${tpl.key}: ${rendered.length}`).toBeLessThan(300);
    }
  });

  it("les emails ont un objet, pas les SMS", () => {
    for (const tpl of DEFAULT_TEMPLATES) {
      if (tpl.channel === "email") expect(tpl.subject).toBeTruthy();
      else expect(tpl.subject).toBeNull();
    }
  });

  it("n'annoncent ni prix, ni délai ferme, ni disponibilité", () => {
    const forbidden = [
      /€|euros?\b/i,
      /\bprix\b|\btarif|\bdevis\b.*\d|\bgratuit/i,
      /\d+\s*(h|heures?|min|minutes?|jours?)\b/i,
      /\bsous\s+\d/i,
      /aujourd'hui|demain|dès\s+(demain|aujourd)|dans\s+l'heure|immédiatement/i,
      /disponib/i,
      /\d/, // aucun chiffre en dur dans un modèle
    ];
    for (const tpl of DEFAULT_TEMPLATES) {
      const text = `${tpl.subject ?? ""}\n${tpl.body}`;
      for (const re of forbidden) expect(re.test(text), `${tpl.key}/${tpl.channel} ~ ${re}`).toBe(false);
    }
  });
});

describe("seedDefaultTemplates", () => {
  it("insère les modèles NON approuvés, sans écraser l'existant", async () => {
    await seedDefaultTemplates(t.db);
    let rows = await t.db.select().from(templates);
    expect(rows).toHaveLength(DEFAULT_TEMPLATES.length);
    expect(rows.every((r) => r.approvedAt === null)).toBe(true);

    // Le propriétaire modifie et approuve un modèle : un nouveau seed ne change rien.
    const target = rows[0];
    const { eq } = await import("drizzle-orm");
    await t.db
      .update(templates)
      .set({ body: "Texte du propriétaire", approvedAt: new Date() })
      .where(eq(templates.id, target.id));
    await seedDefaultTemplates(t.db);
    rows = await t.db.select().from(templates);
    expect(rows).toHaveLength(DEFAULT_TEMPLATES.length);
    const after = rows.find((r) => r.id === target.id);
    expect(after?.body).toBe("Texte du propriétaire");
    expect(after?.approvedAt).toBeInstanceOf(Date);
  });
});
