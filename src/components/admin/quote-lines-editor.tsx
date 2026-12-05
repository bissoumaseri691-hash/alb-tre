"use client";

/**
 * Éditeur des lignes d'un devis (formulaire « Modifier ») : libellé et montant HT par ligne,
 * suppression, trois lignes libres pour ajouter. Totaux et écart avec le montant calculé mis à
 * jour pendant la saisie ; le serveur recalcule et revérifie tout (lib/quotes).
 */
import { useMemo, useState } from "react";
import { centsToInputText, formatEuros, formatPercent, parseSignedEurosToCents } from "@/lib/pricing/money";
import { MODIFICATION_REASON_THRESHOLD_BP, deviationBp, totalsFromLines } from "@/lib/quotes/math";

type Row = { label: string; amount: string; origin: number | null; removed: boolean };

const EXTRA_ROWS = 3;

export function QuoteLinesEditor({
  lines,
  computedHtCents,
  vatRateBp,
  description,
  coverMessage,
}: {
  lines: ReadonlyArray<{ label: string; amountCents: number }>;
  computedHtCents: number;
  vatRateBp: number | null;
  description: string | null;
  coverMessage: string | null;
}) {
  const [rows, setRows] = useState<Row[]>(() => [
    ...lines.map((l, i) => ({ label: l.label, amount: centsToInputText(l.amountCents), origin: i, removed: false })),
    ...Array.from({ length: EXTRA_ROWS }, () => ({ label: "", amount: "", origin: null, removed: false })),
  ]);

  const summary = useMemo(() => {
    const kept = rows.filter((r) => !r.removed && (r.label.trim() || r.amount.trim()));
    const amounts = kept.map((r) => parseSignedEurosToCents(r.amount));
    if (amounts.some((a) => a === null)) return null;
    const totals = totalsFromLines(amounts.map((a) => ({ amountCents: a as number })), vatRateBp);
    return { ...totals, deviation: deviationBp(computedHtCents, totals.totalHtCents) };
  }, [rows, vatRateBp, computedHtCents]);

  const update = (i: number, patch: Partial<Row>) => setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const needsReason = summary !== null && summary.deviation > MODIFICATION_REASON_THRESHOLD_BP;

  return (
    <div className="flex flex-col gap-4 text-sm">
      <table className="w-full">
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th className="pb-1 font-medium">Libellé</th>
            <th className="w-32 pb-1 text-right font-medium">Montant HT (€)</th>
            <th className="w-20 pb-1 text-center font-medium">Retirer</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={r.removed ? "opacity-50" : undefined}>
              <td className="py-1 pr-2">
                <input type="hidden" name={`ligne_${i}_origine`} value={r.origin === null ? "" : String(r.origin)} />
                <input
                  name={`ligne_${i}_libelle`}
                  className="control"
                  value={r.label}
                  maxLength={200}
                  placeholder={r.origin === null ? "Ligne à ajouter (facultatif)" : undefined}
                  aria-label={`Libellé de la ligne ${i + 1}`}
                  onChange={(e) => update(i, { label: e.target.value })}
                />
              </td>
              <td className="py-1 pr-2">
                <input
                  name={`ligne_${i}_montant`}
                  className="control text-right tabular-nums"
                  inputMode="decimal"
                  value={r.amount}
                  placeholder={r.origin === null ? "0,00" : undefined}
                  aria-label={`Montant HT de la ligne ${i + 1}`}
                  onChange={(e) => update(i, { amount: e.target.value })}
                />
              </td>
              <td className="py-1 text-center">
                {r.origin !== null ? (
                  <input
                    type="checkbox"
                    name={`ligne_${i}_supprimer`}
                    className="size-4"
                    checked={r.removed}
                    aria-label={`Retirer la ligne ${i + 1}`}
                    onChange={(e) => update(i, { removed: e.target.checked })}
                  />
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="rounded-card border border-border bg-muted/40 p-3" aria-live="polite">
        {summary ? (
          <dl className="space-y-1">
            <div className="flex justify-between font-semibold">
              <dt>Total HT</dt>
              <dd className="tabular-nums">{formatEuros(summary.totalHtCents)}</dd>
            </div>
            {vatRateBp !== null ? (
              <div className="flex justify-between">
                <dt>TVA ({formatPercent(vatRateBp)})</dt>
                <dd className="tabular-nums">{formatEuros(summary.vatCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between font-semibold">
              <dt>Total TTC</dt>
              <dd className="tabular-nums">{formatEuros(summary.totalTtcCents)}</dd>
            </div>
            <div className={`flex justify-between ${needsReason ? "text-danger-strong" : "text-muted-foreground"}`}>
              <dt>Écart avec le montant calculé ({formatEuros(computedHtCents)} HT)</dt>
              <dd className="tabular-nums">{formatPercent(summary.deviation)}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-danger-strong">Un montant est illisible (exemple attendu : 12,50).</p>
        )}
      </div>

      <label className="flex flex-col gap-1">
        <span className="font-semibold">Motif de la modification{needsReason ? " (obligatoire : écart de plus de 10 %)" : " (facultatif)"}</span>
        <textarea name="motif" className="control" rows={2} maxLength={2000} required={needsReason} placeholder="Ex. : vitres plus grandes que déclaré, geste commercial…" />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Descriptif du devis</span>
        <textarea name="descriptif" className="control" rows={4} maxLength={3000} defaultValue={description ?? ""} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Message au client</span>
        <textarea name="message" className="control" rows={4} maxLength={3000} defaultValue={coverMessage ?? ""} />
      </label>
    </div>
  );
}
