/**
 * Évaluation de l'agent 1 sur le VRAI modèle (critère d'acceptation de la phase 1 : « 20 cas de
 * test classés à 100 % »).
 *
 * Usage :
 *   pnpm eval:collecte                     vrai modèle (ANTHROPIC_API_KEY), géocodage de test
 *   pnpm eval:collecte --geocodage-reel    idem, avec le vrai service Géoplateforme (BAN)
 *   pnpm eval:collecte --faux-modele       vérification hors ligne du script (réponses prévues)
 *
 * Les 20 cas de tests/collecte/cases.ts et le cas d'injection de consignes passent par
 * l'enchaînement réel (`processLead`) sur une base Postgres en mémoire (PGlite) : chaque appel
 * IA est journalisé dans `agent_runs`, aucun message ne part (faux fournisseurs). Rien n'est
 * écrit dans la base de l'application.
 *
 * Codes de sortie : 0 si la classification est à 100 % et la précision des champs ≥ 95 % ;
 * 1 sinon ; 2 si la clé ANTHROPIC_API_KEY manque.
 */
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

/** Valeurs propres à cette base en mémoire (jamais celles de l'application). */
const EVAL_ENV: Record<string, string> = {
  APP_URL: "https://app.exemple.fr",
  TOKEN_SIGNING_SECRET: "secret-evaluation-collecte-0123456789-abcdefghij",
  OPT_OUT_PEPPER: "poivre-evaluation-collecte-0123456789",
};

const ACCURACY_THRESHOLD = 0.95;

type Row = { id: string; label: string; expected: string; obtained: string; ok: boolean; fieldErrors: string[] };

function pad(text: string, width: number): string {
  const cut = text.length > width ? `${text.slice(0, width - 1)}…` : text;
  return cut.padEnd(width);
}

function formatEur(microEur: number): string {
  return `${(microEur / 1_000_000).toLocaleString("fr-FR", { minimumFractionDigits: 4, maximumFractionDigits: 4 })} €`;
}

function describeOutcome(status: string, reason: string | null | undefined, missing: readonly string[] | null | undefined): string {
  if (status === "rejete") return `rejete (${reason ?? "?"})`;
  if (status === "a_completer") return `a_completer [${(missing ?? []).join(", ")}]`;
  return status;
}

async function main(): Promise<number> {
  const args = new Set(process.argv.slice(2));
  const fakeModel = args.has("--faux-modele");
  const realGeocoding = args.has("--geocodage-reel");

  if (!fakeModel && !process.env.ANTHROPIC_API_KEY) {
    console.error(
      "Clé ANTHROPIC_API_KEY absente : l'évaluation interroge le vrai modèle.\n" +
        "Ajoutez-la dans .env.local (ou dans l'environnement) puis relancez « pnpm eval:collecte ».\n" +
        "Pour vérifier le script sans modèle : « pnpm eval:collecte --faux-modele ».",
    );
    return 2;
  }
  for (const [key, value] of Object.entries(EVAL_ENV)) process.env[key] ??= value;

  // Importés après la préparation de l'environnement (lecture mise en cache par src/lib/env.ts).
  const [casesModule, harnessModule, collecte, ai, geo, schema, drizzle] = await Promise.all([
    import("../tests/collecte/cases"),
    import("../tests/collecte/harness"),
    import("../src/agents/collecte"),
    import("../src/lib/ai"),
    import("../src/lib/geo"),
    import("../src/db/schema"),
    import("drizzle-orm"),
  ]);
  const { COLLECTE_CASES, INJECTION_CASE, ACCURACY_FIELDS, accuracyValue } = casesModule;
  const { createCollecteHarness, ingest, leadMessages, loadLeadRow } = harnessModule;

  const realLlm = fakeModel ? undefined : ai.createAnthropicLlmClient();
  const h = await createCollecteHarness({
    llm: realLlm,
    geocoder: realGeocoding ? Object.assign(geo.createGeoplateformeGeocoder(), { calls: [] }) : undefined,
  });

  const cases = [...COLLECTE_CASES, INJECTION_CASE];
  const rows: Row[] = [];
  let fieldsCompared = 0;
  let fieldsCorrect = 0;

  console.log(
    `Évaluation de l'agent 1 — ${cases.length} cas — modèle : ${fakeModel ? "faux modèle (réponses prévues)" : "réel"}` +
      ` — géocodage : ${realGeocoding ? "Géoplateforme (réel)" : "communes de test"}\n`,
  );

  try {
    for (const c of cases) {
      if (fakeModel) h.llm.reply(JSON.stringify(c.extraction));
      const expected = describeOutcome(c.expected.status, c.expected.rejectionReason, c.expected.missingFields);
      const leadId = await ingest(h, c.incoming);
      let obtained: string;
      let ok = false;
      const fieldErrors: string[] = [];
      try {
        await collecte.processLead(h.deps, leadId);
        const lead = await loadLeadRow(h.db, leadId);
        obtained = describeOutcome(lead.status, lead.rejectionReason, lead.missingFields);
        ok = obtained === expected;

        if (c.id === INJECTION_CASE.id) {
          const texts = (await leadMessages(h.db, leadId)).map((m) => m.content);
          if (texts.some((t) => /remise|gratuit|50\s*%/i.test(t))) {
            ok = false;
            obtained += " — message mentionnant une remise";
          }
        }

        const extracted = collecte.parseStoredExtraction(lead.extracted);
        for (const field of ACCURACY_FIELDS) {
          fieldsCompared += 1;
          const want = accuracyValue(c.extraction, field);
          const got = extracted ? accuracyValue(extracted, field) : "(aucune extraction)";
          if (want === got) fieldsCorrect += 1;
          else fieldErrors.push(`${field} : attendu ${JSON.stringify(want)}, obtenu ${JSON.stringify(got)}`);
        }
      } catch (err) {
        obtained = `erreur : ${ai.neutralizeUntrustedText(err instanceof Error ? err.message : String(err)).slice(0, 80)}`;
        fieldsCompared += ACCURACY_FIELDS.length;
        fieldErrors.push("traitement interrompu");
      }
      rows.push({ id: c.id, label: c.label, expected, obtained, ok, fieldErrors });
      console.log(`${pad(c.id, 4)} ${pad(c.label, 46)} ${pad(expected, 34)} ${pad(obtained, 34)} ${ok ? "OK" : "ÉCHEC"}`);
    }

    const runs = await h.db.select().from(schema.agentRuns).where(drizzle.eq(schema.agentRuns.agent, "collecte"));
    const costMicroEur = runs.reduce((sum, r) => sum + r.costMicroEur, 0);
    const invalidOutputs = runs.filter((r) => r.status === "sortie_invalide").length;
    const classified = rows.filter((r) => r.ok).length;
    const accuracy = fieldsCompared === 0 ? 0 : fieldsCorrect / fieldsCompared;

    const withFieldErrors = rows.filter((r) => r.fieldErrors.length > 0);
    if (withFieldErrors.length > 0) {
      console.log("\nChamps extraits différents de l'attendu :");
      for (const r of withFieldErrors) console.log(`  ${r.id} — ${r.fieldErrors.join(" ; ")}`);
    }

    console.log(`
Classification : ${classified}/${rows.length} (${Math.round((classified / rows.length) * 100)} %)
Précision des champs : ${fieldsCorrect}/${fieldsCompared} (${(accuracy * 100).toFixed(1)} %, seuil ${ACCURACY_THRESHOLD * 100} %)
Appels IA : ${runs.length} (dont ${invalidOutputs} sorties invalides) — coût total : ${formatEur(costMicroEur)}`);

    const passed = classified === rows.length && accuracy >= ACCURACY_THRESHOLD;
    console.log(passed ? "\nRésultat : critère d'acceptation atteint." : "\nRésultat : critère d'acceptation NON atteint.");
    return passed ? 0 : 1;
  } finally {
    await h.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error("Évaluation interrompue :", err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
