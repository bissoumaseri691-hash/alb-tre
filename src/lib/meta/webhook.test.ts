import { describe, expect, it } from "vitest";
import { leadgenEventId, MetaWebhookPayloadError, parseLeadgenWebhook, parseWebhookJson } from "./webhook";

/** Notification réaliste : identifiants en nombres JSON (comme l'exemple officiel de Meta). */
const RAW_NUMERIC_IDS = `{
  "object": "page",
  "entry": [
    {
      "id": 102938475610293,
      "time": 1762675300,
      "changes": [
        {
          "field": "leadgen",
          "value": {
            "ad_id": 120211234567890123,
            "form_id": 987654321098765,
            "leadgen_id": 12345678901234567,
            "created_time": 1762675290,
            "page_id": 102938475610293,
            "adgroup_id": 120211234567890124
          }
        },
        {
          "field": "feed",
          "value": { "item": "status", "verb": "add", "post_id": "102938475610293_1" }
        }
      ]
    },
    {
      "id": "102938475610293",
      "time": 1762675400,
      "changes": [
        {
          "field": "leadgen",
          "value": {
            "leadgen_id": "9876543210987654",
            "page_id": "102938475610293",
            "form_id": "987654321098765",
            "created_time": 1762675395
          }
        }
      ]
    }
  ]
}`;

describe("parseWebhookJson", () => {
  it("conserve exactement les identifiants de 17 chiffres (au-delà de 2^53)", () => {
    // Preuve du problème : JSON.parse classique arrondit l'identifiant.
    expect(String((JSON.parse('{"leadgen_id": 12345678901234567}') as { leadgen_id: number }).leadgen_id)).not.toBe(
      "12345678901234567",
    );
    const body = parseWebhookJson(RAW_NUMERIC_IDS) as {
      entry: Array<{ id: unknown; time: unknown; changes: Array<{ value: Record<string, unknown> }> }>;
    };
    expect(body.entry[0].id).toBe("102938475610293");
    expect(body.entry[0].changes[0].value.leadgen_id).toBe("12345678901234567");
    expect(body.entry[0].changes[0].value.ad_id).toBe("120211234567890123");
    // Les nombres qui ne sont pas des identifiants restent des nombres.
    expect(body.entry[0].time).toBe(1762675300);
    expect(body.entry[0].changes[0].value.created_time).toBe(1762675290);
  });

  it("ne modifie pas une clé « id » écrite à l'intérieur d'une chaîne JSON", () => {
    const raw = '{"object":"page","note":"texte \\"id\\": 123 dans une chaîne","entry":[]}';
    expect(parseWebhookJson(raw)).toEqual({ object: "page", note: 'texte "id": 123 dans une chaîne', entry: [] });
  });

  it("lève MetaWebhookPayloadError sur un JSON illisible", () => {
    expect(() => parseWebhookJson("{pas du json")).toThrow(MetaWebhookPayloadError);
  });
});

describe("parseLeadgenWebhook", () => {
  it("extrait chaque création de lead de plusieurs entrées et ignore les autres champs", () => {
    const changes = parseLeadgenWebhook(parseWebhookJson(RAW_NUMERIC_IDS));
    expect(changes).toEqual([
      {
        leadgenId: "12345678901234567",
        pageId: "102938475610293",
        formId: "987654321098765",
        adId: "120211234567890123",
        adgroupId: "120211234567890124",
        createdTime: 1762675290,
      },
      {
        leadgenId: "9876543210987654",
        pageId: "102938475610293",
        formId: "987654321098765",
        createdTime: 1762675395,
      },
    ]);
    for (const c of changes) expect(typeof c.leadgenId).toBe("string");
  });

  it("ignore un objet autre que « page »", () => {
    expect(
      parseLeadgenWebhook({
        object: "instagram",
        entry: [{ id: "1", time: 1, changes: [{ field: "leadgen", value: { leadgen_id: "123" } }] }],
      }),
    ).toEqual([]);
  });

  it("renvoie une liste vide quand aucun changement n'est un leadgen", () => {
    expect(
      parseLeadgenWebhook({ object: "page", entry: [{ id: "1", time: 1, changes: [{ field: "feed", value: {} }] }] }),
    ).toEqual([]);
    expect(parseLeadgenWebhook({ object: "page", entry: [{ id: "1", time: 1 }] })).toEqual([]);
    expect(parseLeadgenWebhook({ object: "page", entry: [] })).toEqual([]);
  });

  it("dédoublonne un même leadgen_id présent deux fois dans le lot", () => {
    const value = { leadgen_id: "444444444444444", page_id: "1", created_time: 1762675290 };
    const changes = parseLeadgenWebhook({
      object: "page",
      entry: [
        { id: "1", time: 1, changes: [{ field: "leadgen", value }] },
        { id: "1", time: 2, changes: [{ field: "leadgen", value }] },
      ],
    });
    expect(changes).toHaveLength(1);
  });

  it("traite les identifiants de publicité « 0 » (lead organique / outil de test) comme absents", () => {
    const [change] = parseLeadgenWebhook({
      object: "page",
      entry: [
        {
          id: "1",
          time: 1,
          changes: [{ field: "leadgen", value: { leadgen_id: "444444444444444", ad_id: "0", adgroup_id: 0, page_id: "1" } }],
        },
      ],
    });
    expect(change).toEqual({ leadgenId: "444444444444444", pageId: "1" });
  });

  it("convertit created_time ISO ou chaîne en secondes Unix", () => {
    const parse = (created_time: unknown) =>
      parseLeadgenWebhook({
        object: "page",
        entry: [{ changes: [{ field: "leadgen", value: { leadgen_id: "555555555555555", created_time } }] }],
      })[0].createdTime;
    expect(parse("1762675290")).toBe(1762675290);
    expect(parse("2026-11-09T08:01:30+0000")).toBe(Date.parse("2026-11-09T08:01:30Z") / 1000);
    expect(parse(null)).toBeUndefined();
  });

  it("refuse un leadgen_id manquant, non numérique ou déjà arrondi par JSON.parse", () => {
    const wrap = (value: unknown) => ({ object: "page", entry: [{ changes: [{ field: "leadgen", value }] }] });
    expect(() => parseLeadgenWebhook(wrap({ page_id: "1" }))).toThrow(MetaWebhookPayloadError);
    expect(() => parseLeadgenWebhook(wrap({ leadgen_id: "abc" }))).toThrow(MetaWebhookPayloadError);
    // 12345678901234568 n'est pas un entier « sûr » : sa valeur exacte est perdue.
    expect(() => parseLeadgenWebhook(wrap({ leadgen_id: 12345678901234568 }))).toThrow(/précision perdue/);
    // Un petit identifiant numérique reste accepté.
    expect(parseLeadgenWebhook(wrap({ leadgen_id: 123456789 }))[0].leadgenId).toBe("123456789");
  });

  it("refuse une enveloppe invalide sans recopier les valeurs reçues dans le message", () => {
    try {
      parseLeadgenWebhook({ object: 42, entry: "jean.dupont@example.fr" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(MetaWebhookPayloadError);
      expect((error as Error).message).not.toContain("jean.dupont");
    }
    expect(() => parseLeadgenWebhook(null)).toThrow(MetaWebhookPayloadError);
  });
});

describe("leadgenEventId", () => {
  it("est déterministe (dédoublonnage Inngest des rejeux)", () => {
    expect(leadgenEventId("12345678901234567")).toBe("meta-leadgen-12345678901234567");
  });
});
