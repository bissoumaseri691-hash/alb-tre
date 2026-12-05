/**
 * Évaluation de l'agent 2 (rédaction du pré-devis) sur le VRAI modèle.
 *
 * Usage : pnpm eval:devis   (ANTHROPIC_API_KEY dans .env.local)
 *
 * Trois demandes qualifiées passent par l'enchaînement réel (`prepareQuoteForLead`) sur une base
 * Postgres en mémoire (PGlite), avec une grille d'EXEMPLE (pas celle du dirigeant) : devis d'un
 * particulier, devis avec remise de passage régulier, visite nécessaire (pas de grille pour les
 * commerces). Vérifie que chaque texte est accepté par le contrôle des montants. Rien n'est
 * envoyé, rien n'est écrit dans la base de l'application.
 *
 * Codes de sortie : 0 si les trois textes sont rédigés et conformes ; 1 sinon ; 2 sans clé.
 */
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

function formatEur(microEur: number): string {
  return `${(microEur / 1_000_000).toLocaleString("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} €`;
}

async function main(): Promise<number> {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("Clé ANTHROPIC_API_KEY absente : ajoutez-la dans .env.local puis relancez « pnpm eval:devis ».");
    return 2;
  }
  process.env.APP_URL ??= "https://app.exemple.fr";

  const [devis, ai, testing, fixtures, geo, notify, pricing, settings, schema, drizzle] = await Promise.all([
    import("../src/agents/devis"),
    import("../src/lib/ai"),
    import("../src/db/testing"),
    import("../src/lib/crm/test-fixtures"),
    import("../src/lib/geo"),
    import("../src/lib/notify"),
    import("../src/lib/pricing"),
    import("../src/lib/settings"),
    import("../src/db/schema"),
    import("drizzle-orm"),
  ]);

  const t = await testing.createTestDb();
  try {
    await settings.seedDefaultSettings(t.db);
    await geo.seedDefaultServiceArea(t.db);
    await pricing.saveWindowGrid(
      t.db,
      "vitres",
      {
        articles: {
          fenetres: { prixCents: 800, minutes: 6 },
          portesFenetres: { prixCents: 1200, minutes: 8 },
          baies: { prixCents: 2200, minutes: 12 },
          fenetresToit: { prixCents: 1500, minutes: 10 },
          vitrines: null,
          portesVitrees: null,
          entrees: null,
        },
        cotesBp: { les_deux: 10000, exterieur: 6000, interieur: 5000 },
        salissureBp: { leger: 10000, standard: 10000, tres_sale: 13000 },
        petitsCarreauxBp: 5000,
        encadrementsBp: 2000,
        veranda: null,
        hauteurBp: { plain_pied: 0, un_etage: 1000, plusieurs_etages: null },
        etageSansAscenseur: { aPartirDe: 3, parEtageCents: 300 },
        frequenceRemiseBp: { une_fois: 0, mensuel: 1500, trimestriel: 1000, semestriel: 500 },
        visiteAuDelaDeVitres: null,
      },
      6000,
    );

    const cases: Array<{ label: string; values: Record<string, unknown> }> = [
      { label: "Maison, 8 fenêtres", values: { service: "vitres", quantity: 8 } },
      {
        label: "Maison, détail + passage trimestriel",
        values: {
          service: "vitres",
          quantity: null,
          options: {
            vitres: {
              lieu: "maison",
              quantites: { fenetres: 6, portesFenetres: 2, baies: 1 },
              cotes: "les_deux",
              hauteur: "un_etage",
              frequence: "trimestriel",
              options: ["encadrements"],
            },
          },
        },
      },
      { label: "Commerce (pas de grille) : visite", values: { service: "vitres_professionnels", quantity: 4 } },
    ];

    const llm = ai.createAnthropicLlmClient();
    const deps = { db: t.db, llm, telegram: notify.createFakeTelegramClient(), appUrl: "https://app.exemple.fr", now: () => new Date() };
    let failures = 0;
    for (const c of cases) {
      const contact = await fixtures.insertContact(t.db, { firstName: "Client", type: "particulier" });
      const lead = await fixtures.insertLead(t.db, { contactId: contact.id, status: "qualifie", city: "Melun", distanceKm: 6, qualifiedAt: new Date(), ...c.values });
      const result = await devis.prepareQuoteForLead(deps, lead.id);
      const [quote] = await t.db.select().from(schema.quotes).where(drizzle.eq(schema.quotes.leadId, lead.id));
      const ok = result.outcome === "soumis" && result.redaction === "ok";
      if (!ok) failures += 1;
      console.log(`\n=== ${c.label} : ${ok ? "OK" : "ÉCHEC"} (${result.outcome}, rédaction ${result.redaction ?? "—"})`);
      console.log(
        quote?.needsVisit
          ? "Visite nécessaire (aucun montant)"
          : `Total HT ${pricing.formatEuros(quote?.totalHtCents ?? 0)} · TTC ${pricing.formatEuros(quote?.totalTtcCents ?? 0)}`,
      );
      console.log(`--- Descriptif\n${quote?.description ?? "(aucun)"}\n--- Message\n${quote?.coverMessage ?? "(aucun)"}`);
    }
    const runs = await t.db.select().from(schema.agentRuns).where(drizzle.eq(schema.agentRuns.agent, "devis"));
    const cost = runs.reduce((sum, r) => sum + r.costMicroEur, 0);
    const invalid = runs.filter((r) => r.status === "sortie_invalide").length;
    console.log(`\nAppels IA : ${runs.length} (dont ${invalid} sorties invalides) — coût total : ${formatEur(cost)}`);
    return failures === 0 ? 0 : 1;
  } finally {
    await t.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
