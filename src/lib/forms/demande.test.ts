import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { contacts, leadEvents, leads } from "@/db/schema";
import { createTestDb, type TestDb } from "@/db/testing";
import { createSignedToken } from "@/lib/messaging/tokens";
import { resetEnvCache, testEnvValues } from "@/lib/messaging/test-fixtures";
import { SETTINGS_DEFAULTS, setSetting } from "@/lib/settings";
import { PhotoValidationError } from "@/lib/storage/photos";
import {
  DEMANDE_MESSAGES,
  checkDemandeFormToken,
  consentFingerprint,
  createDemandeFormToken,
  mapDemandeToIncoming,
  parseDemande,
  readDemandeValues,
  siteSourceRef,
  submitDemande,
  type DemandeDeps,
  type DemandeInput,
} from "./demande";
import { FIELD_MESSAGES } from "./fields";
import { SITE_FORM_PHOTOS_MAX_TOTAL_BYTES, type DemandeValues } from "./shared";

const NOW = new Date("2026-12-05T10:00:00Z");
const CONSENT = "J'accepte d'être recontacté par Nettoyage Test par téléphone, SMS ou email au sujet de ma demande";
const RENDERED_AT = new Date(NOW.getTime() - 60_000);

let t: TestDb;
let n = 0;

beforeAll(async () => {
  for (const [k, v] of Object.entries(testEnvValues())) vi.stubEnv(k, v);
  resetEnvCache();
  t = await createTestDb();
  await setSetting(t.db, "societe", { ...SETTINGS_DEFAULTS.societe, nom: "Nettoyage Test" }, null);
});

afterAll(async () => {
  await t.close();
  vi.unstubAllEnvs();
  resetEnvCache();
});

function validValues(overrides: DemandeValues = {}): DemandeValues {
  n += 1;
  return {
    clientType: "particulier",
    firstName: "Camille",
    lastName: "Martin",
    email: `demande${n}@exemple.fr`,
    phone: "",
    address: "12 rue des Lilas",
    postcode: "77 000",
    city: "Melun",
    service: "fin_de_bail",
    surfaceM2: "45,5",
    soilingLevel: "standard",
    desiredDate: "2026-12-20",
    floor: "3",
    hasElevator: "non",
    message: "Appartement vide.\nClés chez le gardien.",
    consent: "oui",
    ...overrides,
  };
}

function photo(name = "salon.jpg", size = 1000, type = "image/jpeg"): File {
  return new File([new Uint8Array(size)], name, { type });
}

type Fakes = DemandeDeps & {
  emitted: string[];
  uploads: Array<{ count: number; prefix: string }>;
  errors: Array<Record<string, string>>;
};

function fakeDeps(overrides: Partial<DemandeDeps> = {}): Fakes {
  const emitted: string[] = [];
  const uploads: Array<{ count: number; prefix: string }> = [];
  const errors: Array<Record<string, string>> = [];
  return {
    db: t.db,
    now: () => NOW,
    emitLeadReceived: async (leadId) => {
      emitted.push(leadId);
    },
    uploadPhotos: async (files, prefix) => {
      uploads.push({ count: files.length, prefix });
      return files.map((_, i) => `${prefix}/photo-${i}.jpg`);
    },
    reportError: (_err, context) => {
      errors.push(context);
    },
    newFormToken: (consentText) => `nouveau-jeton:${consentFingerprint(consentText)}`,
    throttle: () => true,
    emitted,
    uploads,
    errors,
    ...overrides,
  };
}

function input(overrides: Partial<DemandeInput> = {}): DemandeInput {
  return {
    values: validValues(),
    formToken: createDemandeFormToken(RENDERED_AT, CONSENT, crypto.randomUUID()),
    honeypot: "",
    photos: [],
    ...overrides,
  };
}

describe("jeton du formulaire", () => {
  it("accepte un envoi fait plus de 3 secondes après l'affichage", () => {
    const id = crypto.randomUUID();
    const token = createDemandeFormToken(RENDERED_AT, CONSENT, id);
    expect(checkDemandeFormToken(token, NOW)).toEqual({
      ok: true,
      submissionId: id,
      consentFingerprint: consentFingerprint(CONSENT),
    });
  });

  it("refuse un envoi trop rapide (moins de 3 secondes)", () => {
    const token = createDemandeFormToken(new Date(NOW.getTime() - 2_000), CONSENT);
    expect(checkDemandeFormToken(token, NOW)).toEqual({ ok: false, reason: "trop_rapide" });
  });

  it("refuse un formulaire affiché il y a plus de 24 heures", () => {
    const token = createDemandeFormToken(new Date(NOW.getTime() - 24 * 3600_000 - 1_000), CONSENT);
    expect(checkDemandeFormToken(token, NOW)).toEqual({ ok: false, reason: "invalide" });
  });

  it("refuse un jeton modifié, absent ou émis pour un autre usage", () => {
    const token = createDemandeFormToken(RENDERED_AT, CONSENT);
    const tampered = `${token.slice(0, -2)}${token.endsWith("AA") ? "BB" : "AA"}`;
    expect(checkDemandeFormToken(tampered, NOW).ok).toBe(false);
    expect(checkDemandeFormToken("", NOW).ok).toBe(false);
    expect(checkDemandeFormToken(null, NOW).ok).toBe(false);
    const other = createSignedToken({ p: "complement", l: crypto.randomUUID() }, 3600, RENDERED_AT);
    expect(checkDemandeFormToken(other, NOW).ok).toBe(false);
  });
});

describe("parseDemande", () => {
  it("lit les nombres, la date et les choix saisis à la française", () => {
    const result = parseDemande(validValues({ desiredDate: "20/12/2026" }), NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({
      clientType: "particulier",
      postcode: "77000",
      service: "fin_de_bail",
      surfaceM2: 45.5,
      soilingLevel: "standard",
      desiredDate: "2026-12-20",
      floor: 3,
      hasElevator: false,
      consent: true,
    });
    expect(result.data.message).toBe("Appartement vide.\nClés chez le gardien.");
  });

  it("signale chaque champ obligatoire manquant en français", () => {
    const result = parseDemande({}, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors).toEqual({
      clientType: FIELD_MESSAGES.clientType,
      firstName: FIELD_MESSAGES.firstNameMissing,
      lastName: FIELD_MESSAGES.lastNameMissing,
      email: FIELD_MESSAGES.contactMissing,
      postcode: FIELD_MESSAGES.postcodeMissing,
      service: FIELD_MESSAGES.serviceMissing,
      consent: FIELD_MESSAGES.consent,
    });
  });

  it("exige un email ou un téléphone, et accepte l'un ou l'autre", () => {
    const none = parseDemande(validValues({ email: "", phone: "" }), NOW);
    expect(none.ok ? null : none.fieldErrors.email).toBe(FIELD_MESSAGES.contactMissing);
    expect(parseDemande(validValues({ email: "", phone: "06 12 34 56 78" }), NOW).ok).toBe(true);
  });

  it("exige le nom de la société pour un professionnel", () => {
    const pro = parseDemande(validValues({ clientType: "pro", companyName: "" }), NOW);
    expect(pro.ok ? null : pro.fieldErrors.companyName).toBe(FIELD_MESSAGES.companyMissing);
    expect(parseDemande(validValues({ clientType: "pro", companyName: "Syndic Exemple" }), NOW).ok).toBe(true);
  });

  it("refuse les valeurs invalides avec un message précis", () => {
    const result = parseDemande(
      validValues({
        email: "pas-un-email",
        postcode: "7700",
        service: "toString",
        surfaceM2: "beaucoup",
        desiredDate: "2026-12-01",
        consent: "non",
        clientType: "robot",
      }),
      NOW,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.fieldErrors).toMatchObject({
      email: FIELD_MESSAGES.emailInvalid,
      postcode: FIELD_MESSAGES.postcodeInvalid,
      service: FIELD_MESSAGES.serviceInvalid,
      surfaceM2: FIELD_MESSAGES.surfaceInvalid,
      desiredDate: FIELD_MESSAGES.datePast,
      consent: FIELD_MESSAGES.consent,
      clientType: FIELD_MESSAGES.clientType,
    });
  });

  it("borne la longueur du message libre", () => {
    const result = parseDemande(validValues({ message: "a".repeat(2001) }), NOW);
    expect(result.ok ? null : result.fieldErrors.message).toBe(FIELD_MESSAGES.messageTooLong);
  });
});

describe("readDemandeValues", () => {
  it("ne retient que les champs texte connus", () => {
    const form = new FormData();
    form.set("firstName", "Camille");
    form.set("photos", photo());
    form.set("inconnu", "x");
    form.set("surfaceM2", photo());
    expect(readDemandeValues((name) => form.get(name))).toEqual({ firstName: "Camille" });
  });
});

describe("mapDemandeToIncoming", () => {
  function map(values: DemandeValues) {
    const parsed = parseDemande(values, NOW);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.fieldErrors));
    return mapDemandeToIncoming(parsed.data, {
      submissionId: "11111111-1111-4111-8111-111111111111",
      receivedAt: NOW,
      consentText: "J'accepte d'être recontacté par Nettoyage Test",
      values,
      photos: ["site/x/a.jpg"],
    });
  }

  it("produit une demande du site avec consentement, champs connus et référence idempotente", () => {
    const values = validValues({ email: "camille@exemple.fr" });
    const incoming = map(values);
    expect(incoming).toMatchObject({
      source: "site",
      sourceRef: "site-11111111-1111-4111-8111-111111111111",
      receivedAt: NOW,
      contact: {
        type: "particulier",
        firstName: "Camille",
        lastName: "Martin",
        companyName: null,
        email: "camille@exemple.fr",
        phone: null,
        address: "12 rue des Lilas",
        postcode: "77000",
        city: "Melun",
      },
      consent: { text: "J'accepte d'être recontacté par Nettoyage Test", channel: "site_form", at: NOW },
      known: {
        service: "fin_de_bail",
        surfaceM2: 45.5,
        soilingLevel: "standard",
        desiredDate: "2026-12-20",
        floor: 3,
        hasElevator: false,
      },
      message: "Appartement vide.\nClés chez le gardien.",
      photos: ["site/x/a.jpg"],
    });
    expect(incoming.answers.consent).toBeUndefined();
    expect(incoming.answers.firstName).toBe("Camille");
  });

  it("ignore la surface pour une prestation à la pièce et la quantité pour une prestation au m²", () => {
    expect(map(validValues({ service: "canape", surfaceM2: "20", quantity: "2" })).known).toMatchObject({
      service: "canape",
      quantity: 2,
    });
    expect(map(validValues({ service: "canape", surfaceM2: "20" })).known.surfaceM2).toBeUndefined();
    expect(map(validValues({ quantity: "3" })).known.quantity).toBeUndefined();
  });

  it("« Autre / je ne sais pas » : aucune prestation connue, tout le reste est gardé", () => {
    const incoming = map(validValues({ service: "autre", quantity: "2" }));
    expect(incoming.known.service).toBeUndefined();
    expect(incoming.known).toMatchObject({ surfaceM2: 45.5, quantity: 2 });
  });

  it("ne garde pas l'ascenseur pour un rez-de-chaussée, garde la société d'un professionnel", () => {
    expect(map(validValues({ floor: "RDC", hasElevator: "oui" })).known.hasElevator).toBeUndefined();
    const pro = map(validValues({ clientType: "pro", companyName: "Syndic Exemple" }));
    expect(pro.contact).toMatchObject({ type: "pro", companyName: "Syndic Exemple" });
  });
});

describe("submitDemande", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enregistre la demande, son consentement et ses photos, puis émet « demande reçue »", async () => {
    const deps = fakeDeps();
    const data = input({ photos: [photo(), photo("cuisine.png", 2000, "image/png")] });
    const result = await submitDemande(deps, data);
    expect(result).toMatchObject({ ok: true, created: true, photosSkipped: false });
    if (!result.ok || !result.leadId) throw new Error("demande non créée");

    const [lead] = await t.db.select().from(leads).where(eq(leads.id, result.leadId));
    expect(lead).toMatchObject({ source: "site", status: "nouveau", service: "fin_de_bail", surfaceM2: 45.5 });
    expect(lead.sourceRef).toMatch(/^site-[0-9a-f-]{36}$/);
    expect(lead.photos).toHaveLength(2);
    expect(deps.uploads).toEqual([{ count: 2, prefix: lead.sourceRef.replace(/^site-/, "site/") }]);

    const [contact] = await t.db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    expect(contact.consentChannel).toBe("site_form");
    expect(contact.consentText).toBe(
      "J'accepte d'être recontacté par Nettoyage Test par téléphone, SMS ou email au sujet de ma demande",
    );
    expect(contact.consentAt).toEqual(NOW);

    const events = await t.db.select().from(leadEvents).where(eq(leadEvents.leadId, lead.id));
    expect(events.map((e) => e.type)).toContain("recu");
    expect(deps.emitted).toEqual([lead.id]);
    expect(deps.errors).toEqual([]);
  });

  it("limite par visiteur : refus sans rien écrire ; un champ à corriger ou un double envoi ne consomme rien", async () => {
    let calls = 0;
    let allowed = true;
    const deps = fakeDeps({
      throttle: () => {
        calls += 1;
        return allowed;
      },
    });

    // Champ à corriger : la limite n'est pas consultée.
    await submitDemande(deps, input({ values: validValues({ postcode: "" }) }));
    expect(calls).toBe(0);

    const data = input();
    expect(await submitDemande(deps, data)).toMatchObject({ ok: true, created: true });
    expect(calls).toBe(1);
    // Double envoi du même formulaire : demande déjà là, pas de nouvelle place consommée.
    expect(await submitDemande(deps, data)).toMatchObject({ ok: true, created: false });
    expect(calls).toBe(1);

    allowed = false;
    const before = await t.db.select().from(leads);
    const refused = await submitDemande(deps, input({ photos: [photo()] }));
    expect(refused).toMatchObject({ ok: false, message: DEMANDE_MESSAGES.tooMany, fieldErrors: {} });
    expect(await t.db.select().from(leads)).toHaveLength(before.length);
    expect(deps.uploads).toEqual([]);
    expect(deps.emitted).toHaveLength(2);
  });

  it("un double envoi du même formulaire ne crée qu'une demande et ne redépose pas les photos", async () => {
    const deps = fakeDeps();
    const data = input({ photos: [photo()] });
    const first = await submitDemande(deps, data);
    const second = await submitDemande(deps, data);
    expect(first).toMatchObject({ ok: true, created: true });
    expect(second).toMatchObject({ ok: true, created: false });
    if (!first.ok || !second.ok) return;
    expect(second.leadId).toBe(first.leadId);
    expect(deps.uploads).toHaveLength(1);
    const rows = await t.db
      .select({ id: leads.id })
      .from(leads)
      .where(eq(leads.sourceRef, siteSourceRef(checkSubmissionId(data.formToken))));
    expect(rows).toHaveLength(1);
  });

  it("pot de miel rempli : rien n'est enregistré ni émis", async () => {
    const deps = fakeDeps();
    const data = input({ honeypot: "https://spam.exemple" });
    const result = await submitDemande(deps, data);
    expect(result).toEqual({ ok: true, leadId: null, created: false, photosSkipped: false });
    expect(deps.emitted).toEqual([]);
    const rows = await t.db
      .select()
      .from(leads)
      .where(eq(leads.sourceRef, siteSourceRef(checkSubmissionId(data.formToken))));
    expect(rows).toHaveLength(0);
  });

  it("envoi trop rapide : refusé, jeton conservé ; jeton expiré : refusé, nouveau jeton", async () => {
    const deps = fakeDeps();
    const fast = createDemandeFormToken(new Date(NOW.getTime() - 1_000), CONSENT);
    expect(await submitDemande(deps, input({ formToken: fast }))).toEqual({
      ok: false,
      message: DEMANDE_MESSAGES.tooFast,
      fieldErrors: {},
      formToken: fast,
      consentText: CONSENT,
    });
    const old = createDemandeFormToken(new Date(NOW.getTime() - 25 * 3600_000), CONSENT);
    expect(await submitDemande(deps, input({ formToken: old }))).toEqual({
      ok: false,
      message: DEMANDE_MESSAGES.expired,
      fieldErrors: {},
      formToken: `nouveau-jeton:${consentFingerprint(CONSENT)}`,
      consentText: CONSENT,
    });
    expect(deps.emitted).toEqual([]);
  });

  it("texte de consentement modifié depuis l'affichage : accord redemandé, rien n'est enregistré", async () => {
    const deps = fakeDeps();
    const data = input({ formToken: createDemandeFormToken(RENDERED_AT, "Ancien texte de consentement") });
    expect(await submitDemande(deps, data)).toEqual({
      ok: false,
      message: DEMANDE_MESSAGES.consentChanged,
      fieldErrors: { consent: DEMANDE_MESSAGES.consentChanged },
      formToken: `nouveau-jeton:${consentFingerprint(CONSENT)}`,
      consentText: CONSENT,
    });
    const rows = await t.db
      .select()
      .from(leads)
      .where(eq(leads.sourceRef, siteSourceRef(checkSubmissionId(data.formToken))));
    expect(rows).toHaveLength(0);
    expect(deps.emitted).toEqual([]);
  });

  it("champs à corriger : erreurs par champ, photos à sélectionner de nouveau", async () => {
    const deps = fakeDeps();
    const result = await submitDemande(deps, input({ values: validValues({ postcode: "" }), photos: [photo()] }));
    expect(result).toMatchObject({
      ok: false,
      message: DEMANDE_MESSAGES.fix,
      fieldErrors: { postcode: FIELD_MESSAGES.postcodeMissing, photos: DEMANDE_MESSAGES.reselectPhotos },
    });
    expect(deps.uploads).toEqual([]);
  });

  it("photos refusées (trop lourdes au total, ou octets non conformes) : erreur sur le champ photos", async () => {
    const deps = fakeDeps();
    const heavy = Math.ceil(SITE_FORM_PHOTOS_MAX_TOTAL_BYTES / 2) + 10;
    const tooBig = await submitDemande(deps, input({ photos: [photo("a.jpg", heavy), photo("b.jpg", heavy)] }));
    expect(tooBig.ok ? null : tooBig.fieldErrors.photos).toMatch(/au total/);

    const rejecting = fakeDeps({
      uploadPhotos: async () => {
        throw new PhotoValidationError("Photo n° 1 : ce fichier n'est pas une image.");
      },
    });
    const forged = await submitDemande(rejecting, input({ photos: [photo()] }));
    expect(forged).toMatchObject({ ok: false, fieldErrors: { photos: "Photo n° 1 : ce fichier n'est pas une image." } });
    expect(rejecting.emitted).toEqual([]);
  });

  it("stockage indisponible : la demande est enregistrée sans photos et l'incident signalé", async () => {
    const deps = fakeDeps({
      uploadPhotos: async () => {
        throw new Error("SUPABASE_SECRET_KEY manquante");
      },
    });
    const result = await submitDemande(deps, input({ photos: [photo()] }));
    expect(result).toMatchObject({ ok: true, created: true, photosSkipped: true });
    if (!result.ok || !result.leadId) return;
    const [lead] = await t.db.select().from(leads).where(eq(leads.id, result.leadId));
    expect(lead.photos).toEqual([]);
    expect(deps.errors).toEqual([{ source: "formulaire-demande", etape: "depot-photos" }]);
  });

  it("échec de l'émission : la demande reste enregistrée, l'incident est signalé, la personne voit le merci", async () => {
    const deps = fakeDeps({
      emitLeadReceived: async () => {
        throw new Error("Inngest indisponible");
      },
    });
    const result = await submitDemande(deps, input());
    expect(result).toMatchObject({ ok: true, created: true });
    if (!result.ok || !result.leadId) return;
    const rows = await t.db.select().from(leads).where(eq(leads.id, result.leadId));
    expect(rows).toHaveLength(1);
    expect(deps.errors).toEqual([{ source: "formulaire-demande", etape: "emission-evenement" }]);
  });

  it("erreur de base : message technique, rien d'émis", async () => {
    const broken = fakeDeps({
      db: {
        select: () => {
          throw new Error("connexion perdue");
        },
      } as unknown as DemandeDeps["db"],
    });
    const result = await submitDemande(broken, input());
    expect(result).toMatchObject({ ok: false, message: DEMANDE_MESSAGES.technical });
    expect(broken.emitted).toEqual([]);
    expect(broken.errors).toEqual([{ source: "formulaire-demande", etape: "lecture-reglages" }]);
  });
});

function checkSubmissionId(token: string): string {
  const check = checkDemandeFormToken(token, NOW);
  if (!check.ok) throw new Error("jeton de test invalide");
  return check.submissionId;
}

describe("configuration", () => {
  it("next.config.ts autorise des envois aussi lourds que les photos permises", async () => {
    const { readFile } = await import("node:fs/promises");
    const { SITE_FORM_BODY_SIZE_LIMIT } = await import("./shared");
    const config = await readFile(new URL("../../../next.config.ts", import.meta.url), "utf8");
    expect(config).toContain(`bodySizeLimit: "${SITE_FORM_BODY_SIZE_LIMIT}"`);
  });
});
