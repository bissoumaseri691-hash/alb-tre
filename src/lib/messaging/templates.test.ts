import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "@/db/testing";
import { templates } from "@/db/schema";
import { SERVICES } from "@/lib/domain";
import { stripAiDisclosure } from "./disclosure";
import { extractTemplateVariables, renderTemplate } from "./render";
import { DEFAULT_TEMPLATES, EMAIL_ONLY_TEMPLATE_KEYS, isProspectionFollowUp, isProspectionTemplate, legacyBodies, seedDefaultTemplates, TEMPLATE_KEYS, TEMPLATE_VARIABLES } from "./templates";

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

  it("aucun ne porte la mention « Assistant automatique » ; chaque message nomme la société (décision du 13 décembre 2026)", () => {
    for (const tpl of DEFAULT_TEMPLATES) {
      expect(tpl.body, `${tpl.key}/${tpl.channel}`).not.toMatch(/assistant automatique/i);
      expect(stripAiDisclosure(tpl.body)).toBe(tpl.body);
      // SMS : la société en tête (« Albâtre : bonjour Marie, … ») ; email : signé par la société.
      if (tpl.channel === "sms") expect(tpl.body.startsWith("{{nom_societe}} : "), tpl.key).toBe(true);
      else expect(tpl.body, tpl.key).toMatch(/\{\{nom_societe\}\}|\{\{signature\}\}/);
    }
  });

  it("prospection : un email de personne à personne, sans mention IA, signé par une personne", () => {
    const prospection = DEFAULT_TEMPLATES.filter((x) => isProspectionTemplate(x.key));
    expect(prospection).toHaveLength(4);
    for (const tpl of prospection) {
      expect(tpl.channel).toBe("email");
      expect(tpl.body.startsWith("Bonjour,"), tpl.key).toBe(true);
      expect(tpl.body).not.toContain("Assistant automatique");
      expect(tpl.body).toContain("Bien cordialement,\n\n{{signature}}\n{{nom_societe}}\n{{lien_site}}");
      // Sans téléphone : le dirigeant, en intervention, ne peut souvent pas décrocher ; réponse par email.
      expect(`${tpl.subject}\n${tpl.body}`, tpl.key).not.toContain("{{telephone_societe}}");
      // Court : une centaine de mots au plus hors signature.
      const words = tpl.body.split("Bien cordialement,")[0].split(/\s+/).filter(Boolean);
      expect(words.length, tpl.key).toBeLessThanOrEqual(70);
      if (isProspectionFollowUp(tpl.key)) {
        // Relance : même objet que le premier email (même conversation), plus courte encore.
        expect(tpl.subject).toBe("{{objet}}");
        expect(tpl.body).toContain("{{sujet}}");
        expect(words.length, tpl.key).toBeLessThanOrEqual(45);
      } else {
        // Objet court, comme entre collègues : ni nom de la société, ni tiret.
        expect(tpl.subject?.split(" ").length).toBeLessThanOrEqual(4);
        expect(tpl.subject).not.toMatch(/[–—-]|\{\{/);
      }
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

  it("remplace un ancien texte par défaut jamais retouché, jamais un texte modifié", async () => {
    const { and, eq } = await import("drizzle-orm");
    const syndic = DEFAULT_TEMPLATES.find((x) => x.key === "prospection_syndic")!;
    const entreprise = DEFAULT_TEMPLATES.find((x) => x.key === "prospection_entreprise")!;
    const old = syndic.replaces![0];
    const where = (key: string) => and(eq(templates.key, key as never), eq(templates.channel, "email"));
    await t.db.update(templates).set({ subject: old.subject, body: old.body }).where(where("prospection_syndic"));
    await t.db.update(templates).set({ body: `${entreprise.replaces![0].body}\nP.-S. : texte du dirigeant` }).where(where("prospection_entreprise"));

    await seedDefaultTemplates(t.db, ["prospection_syndic", "prospection_entreprise"]);
    const [s] = await t.db.select().from(templates).where(where("prospection_syndic"));
    expect(s).toMatchObject({ subject: syndic.subject, body: syndic.body });
    const [e] = await t.db.select().from(templates).where(where("prospection_entreprise"));
    expect(e.body).toContain("P.-S. : texte du dirigeant");
  });

  it("retire l'ancienne mention d'un modèle resté intact, même approuvé, en gardant l'approbation", async () => {
    const { and, eq } = await import("drizzle-orm");
    const accuse = DEFAULT_TEMPLATES.find((x) => x.key === "accuse_reception" && x.channel === "sms")!;
    const where = and(eq(templates.key, "accuse_reception"), eq(templates.channel, "sms"));
    const approvedAt = new Date("2026-12-01T10:00:00Z");
    const [legacy] = legacyBodies(accuse).slice(-1);
    expect(legacy.startsWith("Assistant automatique de {{nom_societe}} : bonjour")).toBe(true);
    await t.db.update(templates).set({ body: legacy, approvedAt }).where(where);

    await seedDefaultTemplates(t.db);
    const [row] = await t.db.select().from(templates).where(where);
    expect(row.body).toBe(accuse.body);
    expect(row.approvedAt).toEqual(approvedAt);
  });
});
