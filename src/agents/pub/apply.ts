/**
 * Agent 4 — phase 4d : appliquer chez Meta une proposition VALIDÉE dans « À valider », puis
 * activer d'un clic une pub créée en pause (SPEC « Agent 4 » : « Écriture, seulement après
 * validation ; activation par un clic humain ; aucun budget au-delà du plafond »).
 *
 * - « Couper » validé → la pub passe en pause chez Meta.
 * - « Variantes » validées (ou modifiées) → une pub EN PAUSE par variante, dans le même ensemble
 *   de pubs que la pub source, avec la même image, le même lien et le même formulaire ; seuls les
 *   textes changent. Textes modifiés : relus et recontrôlés par le code (aucun montant, aucune
 *   promesse invérifiable) ; un seul texte refusé → rien n'est créé.
 * - Activer (propriétaire, clic) : seulement une pub créée ici, agent allumé hors simulation, et
 *   budget quotidien de l'ensemble (ou de la campagne) au plus égal au plafond des réglages.
 *
 * Garde-fous : réglage « écriture chez Meta » (désactivé par défaut), jeton présent, compte
 * renseigné, agent 4 allumé. En simulation : rien n'est changé chez Meta (les créations sont
 * seulement VÉRIFIÉES par Meta, option `validate_only`). Le résultat est écrit sur la validation
 * (`preview.application`) et dans le journal des agents. Rejouable : une pub déjà créée (même nom
 * dans l'ensemble) n'est jamais recréée.
 */
import { eq, sql } from "drizzle-orm";
import { approvals, type Approval } from "@/db/schema";
import type { Db } from "@/db/types";
import { getAgentControl } from "@/lib/agents/control";
import { describeError, logAgentRun } from "@/lib/agents/runs";
import { MetaPermissionError } from "@/lib/meta/graph";
import { MetaWriteRejectedError, withVariantText, type MetaAdsWriter } from "@/lib/meta/ads-write";
import { getSetting } from "@/lib/settings";
import { PUB_AGENT } from "./monitor";
import { VariantSchema, adCopyProblems } from "./proposals";

export type ApplyDeps = { db: Db; writer: MetaAdsWriter; writerConfigured: boolean; now: () => Date };

export const APPLICATION_STATUSES = ["applique", "simule", "a_faire_a_la_main", "erreur"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export type CreatedAd = { variant: number; name: string; adId: string; activatedAt: string | null; activatedBy: string | null };

/** Suite donnée chez Meta à une proposition validée (écrite dans `approvals.preview.application`). */
export type AdApplication = { status: ApplicationStatus; at: string; message: string; ads?: CreatedAd[] };

export type ApplyOutcome = { outcome: "ignore" } | { outcome: ApplicationStatus; message: string };

export type Variant = { titre: string; texte: string; description?: string | null };

const MAX_VARIANTS = 5;

// ---------------------------------------------------------------------------
// Textes modifiés par la personne
// ---------------------------------------------------------------------------

/**
 * Relit le texte modifié de la carte « Variantes » (format « Variante N / Titre : / Texte : /
 * Description : ») et le recontrôle comme une sortie d'IA.
 */
export function parseEditedVariants(text: string): { ok: true; variants: Variant[] } | { ok: false; message: string } {
  const normalized = text.replace(/\r\n?/g, "\n");
  const blocks = normalized
    .split(/^[ \t]*Variante[ \t]+\d+[ \t]*:?[ \t]*$/im)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) return { ok: false, message: "Texte modifié vide : aucune variante à créer." };
  if (blocks.length > MAX_VARIANTS) return { ok: false, message: `${MAX_VARIANTS} variantes au plus.` };
  const variants: Variant[] = [];
  for (const [i, block] of blocks.entries()) {
    const fields: Record<string, string> = {};
    let current: string | null = null;
    for (const line of block.split("\n")) {
      const m = /^[ \t]*(Titre|Texte|Description)[ \t]*:[ \t]*(.*)$/i.exec(line);
      if (m) {
        current = m[1].toLowerCase();
        fields[current] = m[2];
      } else if (current) {
        fields[current] = `${fields[current]}\n${line}`;
      }
    }
    const parsed = VariantSchema.safeParse({ titre: fields.titre ?? "", texte: fields.texte ?? "", description: fields.description?.trim() || null });
    if (!parsed.success) {
      return { ok: false, message: `Variante ${i + 1} : titre (3 à 40 caractères) et texte (20 à 300 caractères) obligatoires, description 60 caractères au plus.` };
    }
    const problems = [parsed.data.titre, parsed.data.texte, parsed.data.description ?? ""].flatMap((v) => adCopyProblems(v));
    if (problems.length) return { ok: false, message: `Variante ${i + 1} refusée : ${[...new Set(problems)].join(", ")}.` };
    variants.push(parsed.data);
  }
  return { ok: true, variants };
}

/** Nom de la pub créée : reconnaissable dans le Gestionnaire, unique par validation et variante. */
export function variantAdName(approvalId: string, sourceName: string, index: number): string {
  return `Albâtre · ${sourceName.replace(/\s+/g, " ").trim().slice(0, 50)} · variante ${index + 1} (${approvalId.slice(0, 8)})`;
}

// ---------------------------------------------------------------------------
// Garde-fous communs
// ---------------------------------------------------------------------------

type Gate = { ok: true; simulation: boolean; accountId: string; capCents: number } | { ok: false; reason: string };

async function writeGate(deps: ApplyDeps): Promise<Gate> {
  const settings = await getSetting(deps.db, "publicite");
  if (!settings.ecritureMeta) return { ok: false, reason: "Écriture chez Meta non autorisée (Réglages > Publicité)" };
  if (!deps.writerConfigured) return { ok: false, reason: "Jeton META_ADS_ACCESS_TOKEN absent" };
  if (!settings.compteId) return { ok: false, reason: "Compte publicitaire non renseigné (Réglages > Publicité)" };
  const control = await getAgentControl(deps.db, PUB_AGENT, deps.now());
  if (!control.enabled) return { ok: false, reason: "Agent 4 éteint (écran Agents)" };
  return { ok: true, simulation: control.simulation, accountId: settings.compteId, capCents: settings.plafondJourCents };
}

function readApplication(preview: Record<string, unknown>): AdApplication | null {
  const a = preview.application as AdApplication | undefined;
  return a && typeof a === "object" && (APPLICATION_STATUSES as readonly string[]).includes(a.status) ? a : null;
}

async function saveApplication(db: Db, approvalId: string, application: AdApplication): Promise<void> {
  await db
    .update(approvals)
    .set({ preview: sql`${approvals.preview} || ${JSON.stringify({ application })}::jsonb`, updatedAt: new Date(application.at) })
    .where(eq(approvals.id, approvalId));
}

async function finish(deps: ApplyDeps, approval: Approval, application: AdApplication, simulated: boolean): Promise<ApplyOutcome> {
  await saveApplication(deps.db, approval.id, application);
  await logAgentRun(deps.db, {
    agent: PUB_AGENT,
    step: "appliquer_decision",
    input: { approvalId: approval.id, objectType: approval.objectType, objectId: approval.objectId },
    output: { status: application.status, pubs: application.ads?.map((a) => a.adId) ?? [] },
    status: application.status === "erreur" ? "erreur" : "ok",
    error: application.status === "erreur" ? application.message : null,
    simulated,
  });
  return { outcome: application.status, message: application.message };
}

/** Erreur définitive de Meta (droits, contenu refusé) : notée, jamais rejouée. Le reste remonte (Inngest réessaie). */
function definitiveMessage(err: unknown): string | null {
  if (err instanceof MetaPermissionError || err instanceof MetaWriteRejectedError) return describeError(err).replace(/^\[[^\]]*\]\s*/, "");
  return null;
}

// ---------------------------------------------------------------------------
// Appliquer une décision
// ---------------------------------------------------------------------------

export async function applyAdDecision(deps: ApplyDeps, approvalId: string): Promise<ApplyOutcome> {
  const [approval] = await deps.db.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
  if (!approval || approval.type !== "pub") return { outcome: "ignore" };
  if (approval.status !== "valide" && approval.status !== "modifie") return { outcome: "ignore" };
  if (approval.objectType !== "pub_pause" && approval.objectType !== "pub_variantes") return { outcome: "ignore" };
  const done = readApplication(approval.preview);
  // Déjà appliquée (rejeu de l'événement) : rien de plus. Une erreur peut être retentée.
  if (done && done.status !== "erreur") return { outcome: done.status, message: done.message };

  const at = deps.now().toISOString();
  const gate = await writeGate(deps);
  if (!gate.ok) {
    const what = approval.objectType === "pub_pause" ? "mettez la pub en pause" : "créez les variantes";
    return finish(deps, approval, { status: "a_faire_a_la_main", at, message: `${gate.reason} : ${what} dans le Gestionnaire de publicités.` }, false);
  }
  try {
    return approval.objectType === "pub_pause" ? await applyPause(deps, approval, gate, at) : await applyVariants(deps, approval, gate, at);
  } catch (err) {
    const message = definitiveMessage(err);
    if (message === null) throw err;
    return finish(deps, approval, { status: "erreur", at, message }, gate.simulation);
  }
}

async function applyPause(deps: ApplyDeps, approval: Approval, gate: Extract<Gate, { ok: true }>, at: string): Promise<ApplyOutcome> {
  const adId = String(approval.preview.adId ?? approval.objectId);
  if (gate.simulation) {
    return finish(deps, approval, { status: "simule", at, message: "Simulation : la pub n'a pas été mise en pause chez Meta." }, true);
  }
  await deps.writer.setAdStatus(adId, "PAUSED");
  return finish(deps, approval, { status: "applique", at, message: "Pub mise en pause chez Meta." }, false);
}

async function applyVariants(deps: ApplyDeps, approval: Approval, gate: Extract<Gate, { ok: true }>, at: string): Promise<ApplyOutcome> {
  const preview = approval.preview;
  let variants: Variant[];
  if (approval.status === "modifie" && typeof preview.editedContent === "string") {
    const edited = parseEditedVariants(preview.editedContent);
    if (!edited.ok) return finish(deps, approval, { status: "erreur", at, message: `${edited.message} Rien n'a été créé.` }, gate.simulation);
    variants = edited.variants;
  } else {
    const parsed = VariantSchema.array().min(1).max(MAX_VARIANTS).safeParse(preview.variants);
    if (!parsed.success) return finish(deps, approval, { status: "erreur", at, message: "Variantes illisibles : rien n'a été créé." }, gate.simulation);
    variants = parsed.data;
  }
  // Recontrôle par le code, même pour les textes d'origine.
  for (const [i, v] of variants.entries()) {
    const problems = [v.titre, v.texte, v.description ?? ""].flatMap((t) => adCopyProblems(t));
    if (problems.length) return finish(deps, approval, { status: "erreur", at, message: `Variante ${i + 1} refusée : ${[...new Set(problems)].join(", ")}. Rien n'a été créé.` }, gate.simulation);
  }

  const sourceAdId = String(preview.sourceAdId ?? "");
  const sourceName = String(preview.sourceAdName ?? `Pub ${sourceAdId}`);
  const source = await deps.writer.fetchAdForCopy(sourceAdId);
  if (!source.spec || !source.adsetId) {
    return finish(deps, approval, { status: "a_faire_a_la_main", at, message: source.unsupported ?? "Pub source illisible : créez les variantes à la main." }, gate.simulation);
  }
  const adsetId = source.adsetId;
  const spec = source.spec;

  if (gate.simulation) {
    for (const [i, v] of variants.entries()) {
      await deps.writer.createPausedAd(gate.accountId, { name: variantAdName(approval.id, sourceName, i), adsetId, spec: withVariantText(spec, v) }, { validateOnly: true });
    }
    return finish(
      deps,
      approval,
      { status: "simule", at, message: `Simulation : Meta a vérifié ${variants.length} pub(s) sans rien créer. Quittez la simulation pour les créer en pause.` },
      true,
    );
  }

  const existing = new Map((await deps.writer.listAdSetAds(adsetId)).map((a) => [a.name, a.id] as const));
  const ads: CreatedAd[] = [];
  for (const [i, v] of variants.entries()) {
    const name = variantAdName(approval.id, sourceName, i);
    let adId = existing.get(name) ?? null;
    if (!adId) {
      adId = (await deps.writer.createPausedAd(gate.accountId, { name, adsetId, spec: withVariantText(spec, v) }, { validateOnly: false })).id;
    }
    if (!adId) throw new MetaWriteRejectedError("Meta n'a pas renvoyé l'identifiant de la pub créée.");
    ads.push({ variant: i + 1, name, adId, activatedAt: null, activatedBy: null });
  }
  return finish(
    deps,
    approval,
    { status: "applique", at, message: `${ads.length} pub(s) créée(s) EN PAUSE chez Meta (examen de Meta en cours). Activez-les depuis l'écran Publicité.`, ads },
    false,
  );
}

// ---------------------------------------------------------------------------
// Activer d'un clic
// ---------------------------------------------------------------------------

export type ActivationResult = { ok: true; message: string } | { ok: false; message: string };

function euros(cents: number): string {
  const e = Math.trunc(cents / 100);
  const c = cents % 100;
  return `${e}${c ? `,${String(c).padStart(2, "0")}` : ""} €`;
}

/**
 * Active une pub créée en pause par l'application. Vérifie d'abord le budget quotidien chez Meta
 * (ensemble de pubs, sinon campagne) : au-delà du plafond, ou sans budget quotidien, refus.
 * La personne qui décide est vérifiée par l'action serveur (`ads:decide`).
 */
export async function activateCreatedAd(deps: ApplyDeps, input: { approvalId: string; adId: string; userId: string }): Promise<ActivationResult> {
  const [approval] = await deps.db.select().from(approvals).where(eq(approvals.id, input.approvalId)).limit(1);
  const application = approval ? readApplication(approval.preview) : null;
  const ad = application?.status === "applique" ? application.ads?.find((a) => a.adId === input.adId) : undefined;
  if (!approval || approval.type !== "pub" || !ad) return { ok: false, message: "Seule une pub créée en pause par l'application peut être activée ici." };
  if (ad.activatedAt) return { ok: true, message: "Cette pub est déjà activée." };

  const gate = await writeGate(deps);
  if (!gate.ok) return { ok: false, message: `${gate.reason} : activation impossible depuis l'application.` };
  if (gate.simulation) return { ok: false, message: "Mode simulation : quittez la simulation de l'agent 4 (écran Agents) pour activer une pub." };
  if (gate.capCents <= 0) return { ok: false, message: "Réglez d'abord le plafond de budget par jour (Réglages > Publicité)." };

  try {
    const budget = await deps.writer.fetchAdBudget(input.adId);
    if (budget.dailyCents === null) {
      return { ok: false, message: "Pas de budget quotidien chez Meta (budget total) : le plafond ne peut pas être vérifié, activez-la dans le Gestionnaire de publicités." };
    }
    if (budget.dailyCents > gate.capCents) {
      const where = budget.level === "campagne" ? "de la campagne" : "de l'ensemble de pubs";
      return { ok: false, message: `Budget quotidien ${where} : ${euros(budget.dailyCents)}, au-dessus du plafond de ${euros(gate.capCents)} (Réglages > Publicité). Rien n'a été activé.` };
    }
    await deps.writer.setAdStatus(input.adId, "ACTIVE");
  } catch (err) {
    const message = definitiveMessage(err);
    if (message !== null) return { ok: false, message };
    return { ok: false, message: "Meta ne répond pas pour l'instant : réessayez dans quelques minutes." };
  }

  const at = deps.now().toISOString();
  await deps.db.transaction(async (tx) => {
    const [current] = await tx.select().from(approvals).where(eq(approvals.id, approval.id)).limit(1).for("update");
    const app = current ? readApplication(current.preview) : null;
    if (!current || !app?.ads) return;
    const ads = app.ads.map((a) => (a.adId === input.adId && !a.activatedAt ? { ...a, activatedAt: at, activatedBy: input.userId } : a));
    await tx
      .update(approvals)
      .set({ preview: sql`${approvals.preview} || ${JSON.stringify({ application: { ...app, ads } })}::jsonb`, updatedAt: new Date(at) })
      .where(eq(approvals.id, current.id));
  });
  await logAgentRun(deps.db, {
    agent: PUB_AGENT,
    step: "activer_pub",
    input: { approvalId: approval.id, adId: input.adId },
    output: { activee: true },
    status: "ok",
  });
  return { ok: true, message: "Pub activée chez Meta. Elle diffusera une fois approuvée par Meta." };
}
