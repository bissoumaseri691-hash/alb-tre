import { createHmac } from "node:crypto";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { contacts, optOuts } from "@/db/schema";
import type { DbOrTx } from "@/db/types";
import { normalizeEmail, normalizePhone } from "@/lib/crm/normalize";
import { OPT_OUT_KINDS, type OptOutKind } from "@/lib/domain";
import { requireEnv } from "@/lib/env";

/**
 * Liste d'opposition (`opt_outs`) : on ne stocke qu'un HMAC-SHA256 de la valeur normalisée
 * (email en minuscules, téléphone E.164), poivré par OPT_OUT_PEPPER. Elle survit à la suppression
 * d'un contact (RGPD) et est vérifiée avant TOUT envoi.
 */

export class InvalidOptOutValueError extends Error {
  constructor(kind: OptOutKind) {
    super(kind === "email" ? "Adresse email invalide pour la liste d'opposition." : "Numéro de téléphone invalide pour la liste d'opposition.");
    this.name = "InvalidOptOutValueError";
  }
}

export function normalizeOptOutValue(kind: OptOutKind, value: string | null | undefined): string | null {
  return kind === "email" ? normalizeEmail(value) : normalizePhone(value);
}

function hmacHex(normalized: string): string {
  return createHmac("sha256", requireEnv("OPT_OUT_PEPPER")).update(normalized, "utf8").digest("hex");
}

/** HMAC-SHA256(valeur normalisée, OPT_OUT_PEPPER) en hexadécimal. Lève si la valeur est invalide. */
export function hashOptOutValue(kind: OptOutKind, value: string): string {
  const normalized = normalizeOptOutValue(kind, value);
  if (!normalized) throw new InvalidOptOutValueError(kind);
  return hmacHex(normalized);
}

function hashesOf(kind: OptOutKind, values: ReadonlyArray<string | null | undefined>): string[] {
  const set = new Set<string>();
  for (const value of values) {
    const normalized = normalizeOptOutValue(kind, value);
    if (normalized) set.add(hmacHex(normalized));
  }
  return [...set];
}

/** Vrai si l'un des emails ou téléphones fournis est dans la liste d'opposition. */
export async function isAnyOptedOut(
  db: DbOrTx,
  values: { emails?: ReadonlyArray<string | null | undefined>; phones?: ReadonlyArray<string | null | undefined> },
): Promise<boolean> {
  const emailHashes = hashesOf("email", values.emails ?? []);
  const phoneHashes = hashesOf("phone", values.phones ?? []);
  const conditions = [];
  if (emailHashes.length > 0) conditions.push(and(eq(optOuts.kind, "email"), inArray(optOuts.valueHash, emailHashes)));
  if (phoneHashes.length > 0) conditions.push(and(eq(optOuts.kind, "phone"), inArray(optOuts.valueHash, phoneHashes)));
  if (conditions.length === 0) return false;
  const rows = await db
    .select({ id: optOuts.id })
    .from(optOuts)
    .where(or(...conditions))
    .limit(1);
  return rows.length > 0;
}

/** Vérifie l'email ET le téléphone (une opposition sur l'un vaut pour la personne). */
export async function isOptedOut(db: DbOrTx, c: { email?: string | null; phone?: string | null }): Promise<boolean> {
  return isAnyOptedOut(db, { emails: [c.email], phones: [c.phone] });
}

const AddOptOutSchema = z.object({
  kind: z.enum(OPT_OUT_KINDS),
  value: z.string().min(1).max(320),
  source: z.string().trim().min(1).max(100),
});

/**
 * Ajoute une valeur à la liste d'opposition (idempotent) et marque `opposition_at` sur les
 * contacts correspondants (email normalisé ou téléphone E.164).
 */
export async function addOptOut(db: DbOrTx, p: { kind: OptOutKind; value: string; source: string }): Promise<void> {
  const input = AddOptOutSchema.parse(p);
  const normalized = normalizeOptOutValue(input.kind, input.value);
  if (!normalized) throw new InvalidOptOutValueError(input.kind);

  await db
    .insert(optOuts)
    .values({ kind: input.kind, valueHash: hmacHex(normalized), source: input.source })
    .onConflictDoNothing({ target: [optOuts.kind, optOuts.valueHash] });

  const now = new Date();
  const match =
    input.kind === "email"
      ? or(
          eq(contacts.emailNormalized, normalized),
          and(isNull(contacts.emailNormalized), sql`lower(trim(${contacts.email})) = ${normalized}`),
        )
      : eq(contacts.phoneE164, normalized);
  await db
    .update(contacts)
    .set({ oppositionAt: now, updatedAt: now })
    .where(and(match, isNull(contacts.oppositionAt)));
}
