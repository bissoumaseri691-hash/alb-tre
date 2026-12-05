/**
 * Écran « Réglages », partie 2 : Collecte, Horaires, Notifications, IA, Utilisateurs.
 * Droits revérifiés dans la logique, validation des formulaires, lignes répétées (correspondance
 * Meta, tarifs), impossibilité de se désactiver soi-même.
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { contacts, leads, settings, users } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import type { CurrentUser } from "@/lib/auth/types";
import {
  countTelegramRecipients,
  loadSettingsValue,
  saveAiSettings,
  saveCollecteSettings,
  saveHorairesSettings,
  saveNotificationsSettings,
} from "@/lib/dashboard/settings";
import { loadUsers, saveUser } from "@/lib/dashboard/users";
import { SETTINGS_DEFAULTS, seedDefaultSettings } from "@/lib/settings";

let t: TestDb;
const owner: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "proprietaire" };
const employee: Pick<CurrentUser, "id" | "role"> = { id: randomUUID(), role: "employe" };

/** Formulaire ; une valeur tableau produit un champ répété (lignes). */
function form(values: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value)) for (const v of value) data.append(key, v);
    else data.set(key, value);
  }
  return data;
}

beforeAll(async () => {
  t = await createTestDb();
});

afterAll(async () => {
  await t.close();
});

beforeEach(async () => {
  await t.db.delete(leads);
  await t.db.delete(contacts);
  await t.db.delete(users);
  await t.db.delete(settings);
  await seedDefaultSettings(t.db);
  await t.db.insert(users).values([
    { id: owner.id, email: "patron@exemple.fr", fullName: "Patron", role: "proprietaire", telegramChatId: "111" },
    { id: employee.id, email: "employe@exemple.fr", fullName: "Alex", role: "employe" },
  ]);
});

// ---------------------------------------------------------------------------
// Collecte
// ---------------------------------------------------------------------------

const COLLECTE = {
  canalComplement: "email",
  delaiRelanceComplementHeures: "48",
  texteConsentementMeta: "J'accepte d'être recontacté par {{nom_societe}} au sujet de ma demande",
  texteConsentementSite: "J'accepte d'être recontacté par {{nom_societe}}\r\npar email ou SMS",
  alerteLeadNonTraiteMinutes: "45",
  validiteLienComplementJours: "10",
  formulairesMetaConsentementObligatoire: "1234567890123456, 1234567890123456 987654321",
  metaCle: ["surface", "", "Code postal ?", "ville"],
  metaChamp: ["surface_m2", "", "code_postal", "city"],
};

describe("Collecte", () => {
  it("enregistre les réglages, la correspondance (synonymes ramenés au champ) et les formulaires", async () => {
    expect(await saveCollecteSettings(t.db, owner, form(COLLECTE))).toEqual({
      ok: true,
      message: "Réglages de la collecte enregistrés. Ils s'appliquent aux prochaines demandes.",
    });
    expect(await loadSettingsValue(t.db, "collecte")).toEqual({
      canalComplement: "email",
      delaiRelanceComplementHeures: 48,
      texteConsentementMeta: "J'accepte d'être recontacté par {{nom_societe}} au sujet de ma demande",
      texteConsentementSite: "J'accepte d'être recontacté par {{nom_societe}} par email ou SMS",
      alerteLeadNonTraiteMinutes: 45,
      validiteLienComplementJours: 10,
      formulairesMetaConsentementObligatoire: ["1234567890123456", "987654321"],
      // Réglage absent de l'onglet : conservé tel quel (fusion avec la valeur actuelle).
      prestationsProposees: SETTINGS_DEFAULTS.collecte.prestationsProposees,
      correspondanceFormulaireMeta: { surface: "surface_m2", "Code postal ?": "postcode", ville: "city" },
    });
    const [row] = await t.db.select().from(settings).where(eq(settings.key, "collecte"));
    expect(row.updatedBy).toBe(owner.id);
  });

  it("accepte une correspondance vide (les clés standard de Meta restent reconnues)", async () => {
    const result = await saveCollecteSettings(t.db, owner, form({ ...COLLECTE, metaCle: [], metaChamp: [] }));
    expect(result.ok).toBe(true);
    expect((await loadSettingsValue(t.db, "collecte")).correspondanceFormulaireMeta).toEqual({});
  });

  it.each([
    [{ metaCle: ["surface", "surface"], metaChamp: ["surface_m2", "rooms"] }, "La clé « surface » apparaît deux fois."],
    [{ metaCle: ["surface"], metaChamp: [""] }, "Ligne 1 (« surface ») : choisissez le champ de la fiche."],
    [{ metaCle: ["surface"], metaChamp: ["prix"] }, "Ligne 1 (« surface ») : choisissez le champ de la fiche."],
    [{ metaCle: [""], metaChamp: ["city"] }, "Ligne 1 : indiquez la clé de la question Meta."],
    [{ metaCle: ["a", "b"], metaChamp: ["city"] }, "Correspondance du formulaire Meta illisible : rechargez la page."],
  ])("refuse une correspondance invalide %#", async (rows, message) => {
    const result = await saveCollecteSettings(t.db, owner, form({ ...COLLECTE, ...rows }));
    expect(result).toEqual({ ok: false, error: "Certains champs sont à corriger.", fieldErrors: { correspondanceFormulaireMeta: message } });
    expect(await loadSettingsValue(t.db, "collecte")).toEqual(SETTINGS_DEFAULTS.collecte);
  });

  it("refuse des identifiants de formulaire non numériques", async () => {
    const result = await saveCollecteSettings(t.db, owner, form({ ...COLLECTE, formulairesMetaConsentementObligatoire: "123456789 mon-formulaire" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.formulairesMetaConsentementObligatoire).toContain("mon-formulaire");
  });

  it.each([
    [{ delaiRelanceComplementHeures: "0" }, "delaiRelanceComplementHeures"],
    [{ delaiRelanceComplementHeures: "2,5" }, "delaiRelanceComplementHeures"],
    [{ validiteLienComplementJours: "61" }, "validiteLienComplementJours"],
    [{ alerteLeadNonTraiteMinutes: "1" }, "alerteLeadNonTraiteMinutes"],
    [{ canalComplement: "courrier" }, "canalComplement"],
    [{ texteConsentementSite: "J'accepte {{prenom}} des messages" }, "texteConsentementSite"],
    [{ texteConsentementMeta: "J'accepte {{nom_societe}" }, "texteConsentementMeta"],
    [{ texteConsentementMeta: "  oui " }, "texteConsentementMeta"],
  ])("refuse une valeur invalide %#", async (patch, field) => {
    const result = await saveCollecteSettings(t.db, owner, form({ ...COLLECTE, ...patch }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fieldErrors ?? {})).toContain(field);
    expect(await loadSettingsValue(t.db, "collecte")).toEqual(SETTINGS_DEFAULTS.collecte);
  });

  it("est refusé à un employé", async () => {
    const result = await saveCollecteSettings(t.db, employee, form(COLLECTE));
    expect(result).toEqual({ ok: false, error: "Seul le propriétaire peut modifier les réglages." });
    expect(await loadSettingsValue(t.db, "collecte")).toEqual(SETTINGS_DEFAULTS.collecte);
  });
});

// ---------------------------------------------------------------------------
// Horaires
// ---------------------------------------------------------------------------

describe("Horaires", () => {
  it("enregistre les heures normalisées", async () => {
    const result = await saveHorairesSettings(t.db, owner, form({ fuseau: "Indian/Reunion", smsDebut: "9:00", smsFin: "19:30:00", recapMatin: "07:00" }));
    expect(result).toEqual({ ok: true, message: "Horaires enregistrés." });
    expect(await loadSettingsValue(t.db, "horaires")).toEqual({ fuseau: "Indian/Reunion", smsDebut: "09:00", smsFin: "19:30", recapMatin: "07:00" });
  });

  it("accepte une plage de nuit mais pas une plage vide", async () => {
    expect((await saveHorairesSettings(t.db, owner, form({ fuseau: "Europe/Paris", smsDebut: "22:00", smsFin: "06:00", recapMatin: "07:30" }))).ok).toBe(true);
    const result = await saveHorairesSettings(t.db, owner, form({ fuseau: "Europe/Paris", smsDebut: "08:00", smsFin: "08:00", recapMatin: "07:30" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fieldErrors ?? {})).toEqual(["smsFin"]);
  });

  it("refuse un fuseau inconnu ou une heure invalide", async () => {
    for (const patch of [{ fuseau: "Europe/Melun" }, { smsDebut: "25:00" }, { recapMatin: "" }]) {
      const result = await saveHorairesSettings(t.db, owner, form({ fuseau: "Europe/Paris", smsDebut: "08:30", smsFin: "20:00", recapMatin: "07:30", ...patch }));
      expect(result.ok).toBe(false);
    }
    expect(await loadSettingsValue(t.db, "horaires")).toEqual(SETTINGS_DEFAULTS.horaires);
  });

  it("est refusé à un employé", async () => {
    const result = await saveHorairesSettings(t.db, employee, form({ fuseau: "Europe/Paris", smsDebut: "08:30", smsFin: "20:00", recapMatin: "07:30" }));
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

describe("Notifications", () => {
  it("lit les cases à cocher (absente = décochée)", async () => {
    const rappel = { relancesRappelMinutes: "15, 5", whatsappModeleAlerte: "alerte_nouvelle_demande", whatsappModeleRelance: "relance_rappel", whatsappLangue: "fr" };
    expect(await saveNotificationsSettings(t.db, owner, form({ emailRecapActif: "on", alerteRappelActive: "on", ...rappel }))).toEqual({
      ok: true,
      message: "Notifications enregistrées.",
    });
    expect(await loadSettingsValue(t.db, "notifications")).toEqual({
      ...SETTINGS_DEFAULTS.notifications,
      telegramActif: false,
      emailRecapActif: true,
      alerteRappelActive: true,
      relancesRappelMinutes: [5, 15],
    });
    await saveNotificationsSettings(t.db, owner, form({ telegramActif: "on", ...rappel, relancesRappelMinutes: "" }));
    expect(await loadSettingsValue(t.db, "notifications")).toMatchObject({
      telegramActif: true,
      emailRecapActif: false,
      alerteRappelActive: false,
      relancesRappelMinutes: [],
    });
  });

  it("refuse des délais de relance ou un nom de modèle invalides", async () => {
    const bad = await saveNotificationsSettings(
      t.db,
      owner,
      form({ relancesRappelMinutes: "5, 300, x", whatsappModeleAlerte: "Alerte Nouvelle", whatsappModeleRelance: "relance_rappel", whatsappLangue: "français" }),
    );
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(Object.keys(bad.fieldErrors ?? {}).sort()).toEqual(["relancesRappelMinutes", "whatsappLangue", "whatsappModeleAlerte"]);
  });

  it("est refusé à un employé", async () => {
    expect((await saveNotificationsSettings(t.db, employee, form({}))).ok).toBe(false);
    expect(await loadSettingsValue(t.db, "notifications")).toEqual(SETTINGS_DEFAULTS.notifications);
  });

  it("compte les propriétaires actifs joignables par Telegram", async () => {
    expect(await countTelegramRecipients(t.db)).toMatchObject({ owners: 1, withTelegram: 1 });
    await t.db.insert(users).values([
      { id: randomUUID(), email: "associe@exemple.fr", role: "proprietaire", phone: "06 12 34 56 78" },
      { id: randomUUID(), email: "ancien@exemple.fr", role: "proprietaire", telegramChatId: "222", active: false },
      { id: randomUUID(), email: "autre@exemple.fr", role: "employe", telegramChatId: "333" },
    ]);
    expect(await countTelegramRecipients(t.db)).toMatchObject({ owners: 2, withTelegram: 1, withWhatsapp: 1 });
  });
});

// ---------------------------------------------------------------------------
// IA
// ---------------------------------------------------------------------------

const AI = {
  plafondMensuelEur: "75,50",
  modeleTri: "claude-haiku-5-5",
  modeleRedaction: " Claude-Sonnet-5-5 ",
  tauxUsdEur: "0,9",
  prixModele: ["claude-haiku-5-5", "", "claude-sonnet-5-5"],
  prixEntree: ["0,1", "", "2"],
  prixSortie: ["0,5", "", "10"],
};

describe("IA", () => {
  it("enregistre plafond, modèles, taux et tarifs saisis à la française", async () => {
    expect(await saveAiSettings(t.db, owner, form(AI))).toEqual({ ok: true, message: "Réglages de l'IA enregistrés." });
    expect(await loadSettingsValue(t.db, "ia")).toEqual({
      plafondMensuelEur: 75.5,
      modeleTri: "claude-haiku-5-5",
      modeleRedaction: "claude-sonnet-5-5",
      tauxUsdEur: 0.9,
      prixModeles: {
        "claude-haiku-5-5": { entreeUsdParMtok: 0.1, sortieUsdParMtok: 0.5 },
        "claude-sonnet-5-5": { entreeUsdParMtok: 2, sortieUsdParMtok: 10 },
      },
    });
  });

  it("exige le tarif des modèles utilisés", async () => {
    const result = await saveAiSettings(t.db, owner, form({ ...AI, modeleTri: "claude-opus-5-5" }));
    expect(result).toEqual({
      ok: false,
      error: "Certains champs sont à corriger.",
      fieldErrors: { modeleTri: "Modèle de tri : ajoutez le tarif de « claude-opus-5-5 » dans le tableau." },
    });
    expect(await loadSettingsValue(t.db, "ia")).toEqual(SETTINGS_DEFAULTS.ia);
  });

  it.each([
    [{ prixModele: [], prixEntree: [], prixSortie: [] }, "Indiquez au moins un tarif"],
    [{ prixModele: ["claude-haiku-5-5", "claude-haiku-5-5"], prixEntree: ["1", "1"], prixSortie: ["1", "1"] }, "deux tarifs"],
    [{ prixModele: ["claude-haiku-5-5"], prixEntree: ["-1"], prixSortie: ["1"] }, "entre 0 et 1 000"],
    [{ prixModele: ["claude-haiku-5-5"], prixEntree: [""], prixSortie: ["1"] }, "entre 0 et 1 000"],
    [{ prixModele: ["claude haiku"], prixEntree: ["1"], prixSortie: ["1"] }, "identifiant de modèle invalide"],
    [{ prixModele: ["claude-haiku-5-5"], prixEntree: ["1"], prixSortie: [] }, "illisible"],
  ])("refuse un tableau de tarifs invalide %#", async (rows, message) => {
    const result = await saveAiSettings(t.db, owner, form({ ...AI, ...rows }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.prixModeles).toContain(message);
  });

  it.each([
    [{ plafondMensuelEur: "0" }, "plafondMensuelEur"],
    [{ plafondMensuelEur: "dix" }, "plafondMensuelEur"],
    [{ tauxUsdEur: "11" }, "tauxUsdEur"],
    [{ modeleTri: "" }, "modeleTri"],
  ])("refuse une valeur invalide %#", async (patch, field) => {
    const result = await saveAiSettings(t.db, owner, form({ ...AI, ...patch }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.fieldErrors ?? {})).toContain(field);
  });

  it("est refusé à un employé", async () => {
    expect((await saveAiSettings(t.db, employee, form(AI))).ok).toBe(false);
    expect(await loadSettingsValue(t.db, "ia")).toEqual(SETTINGS_DEFAULTS.ia);
  });
});

// ---------------------------------------------------------------------------
// Utilisateurs
// ---------------------------------------------------------------------------

async function addLead(status: "nouveau" | "qualifie" | "signe" | "perdu", assignedTo: string | null): Promise<void> {
  const [c] = await t.db.insert(contacts).values({ firstName: "Client" }).returning({ id: contacts.id });
  await t.db.insert(leads).values({ contactId: c.id, source: "site", sourceRef: randomUUID(), status, assignedTo });
}

function userForm(id: string, values: Record<string, string> = {}): FormData {
  return form({ id, fullName: "", phone: "", telegramChatId: "", ...values });
}

describe("Utilisateurs", () => {
  it("liste les comptes, propriétaires d'abord, avec leurs demandes en cours", async () => {
    await addLead("nouveau", employee.id);
    await addLead("qualifie", employee.id);
    await addLead("signe", employee.id);
    await addLead("nouveau", null);
    const list = await loadUsers(t.db);
    expect(list.map((u) => [u.email, u.role, u.openLeads])).toEqual([
      ["patron@exemple.fr", "proprietaire", 0],
      ["employe@exemple.fr", "employe", 2],
    ]);
  });

  it("enregistre le nom, le téléphone normalisé et l'identifiant Telegram", async () => {
    const result = await saveUser(t.db, owner, userForm(employee.id, { fullName: " Alex Martin ", phone: "06 12 34 56 78", telegramChatId: "-1001234567890", active: "on" }));
    expect(result).toEqual({ ok: true, message: "Compte enregistré." });
    const [row] = await t.db.select().from(users).where(eq(users.id, employee.id));
    expect(row).toMatchObject({ fullName: "Alex Martin", phone: "+33612345678", telegramChatId: "-1001234567890", active: true });

    // Champs vidés : valeurs nulles.
    await saveUser(t.db, owner, userForm(employee.id, { active: "on" }));
    const [cleared] = await t.db.select().from(users).where(eq(users.id, employee.id));
    expect(cleared).toMatchObject({ fullName: null, phone: null, telegramChatId: null, active: true });
  });

  it("signale l'absence de modification", async () => {
    const result = await saveUser(t.db, owner, userForm(owner.id, { fullName: "Patron", telegramChatId: "111", active: "on" }));
    expect(result).toEqual({ ok: true, message: "Aucune modification." });
  });

  it("refuse un téléphone ou un identifiant Telegram invalide", async () => {
    const bad = await saveUser(t.db, owner, userForm(employee.id, { phone: "123", active: "on" }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.fieldErrors ?? {})).toEqual(["phone"]);
    const badTelegram = await saveUser(t.db, owner, userForm(employee.id, { telegramChatId: "@alex", active: "on" }));
    expect(badTelegram.ok).toBe(false);
    if (!badTelegram.ok) expect(Object.keys(badTelegram.fieldErrors ?? {})).toEqual(["telegramChatId"]);
  });

  it("ne permet pas de se désactiver soi-même", async () => {
    const result = await saveUser(t.db, owner, userForm(owner.id, { fullName: "Patron" }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("Vous ne pouvez pas désactiver votre propre compte.");
    const [row] = await t.db.select().from(users).where(eq(users.id, owner.id));
    expect(row.active).toBe(true);
  });

  it("désactive un compte en signalant ses demandes en cours, puis le réactive", async () => {
    await addLead("nouveau", employee.id);
    await addLead("perdu", employee.id);
    expect(await saveUser(t.db, owner, userForm(employee.id, { fullName: "Alex" }))).toEqual({
      ok: true,
      message: "Compte désactivé : il ne peut plus se connecter. 1 demande en cours lui reste assignée : réassignez-les depuis le pipeline.",
    });
    const [row] = await t.db.select().from(users).where(eq(users.id, employee.id));
    expect(row.active).toBe(false);
    expect(await saveUser(t.db, owner, userForm(employee.id, { fullName: "Alex", active: "on" }))).toEqual({ ok: true, message: "Compte réactivé." });
  });

  it("refuse un compte inconnu et un employé", async () => {
    expect(await saveUser(t.db, owner, userForm(randomUUID(), { active: "on" }))).toEqual({ ok: false, error: "Ce compte n'existe plus." });
    expect((await saveUser(t.db, owner, userForm("pas-un-uuid", { active: "on" }))).ok).toBe(false);
    const result = await saveUser(t.db, employee, userForm(employee.id, { fullName: "Moi", active: "on" }));
    expect(result).toEqual({ ok: false, error: "Seul le propriétaire peut modifier les réglages." });
  });
});
