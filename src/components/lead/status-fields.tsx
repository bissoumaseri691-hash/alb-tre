"use client";

import { useId, useState } from "react";
import { LOSS_OPTIONS, REJECTION_OPTIONS, reasonKindFor } from "@/lib/dashboard/pipeline-model";
import { LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/domain";

/** Choix du nouveau statut ; le motif n'apparaît (et n'est exigé) que pour « Perdu » et « Rejeté ». */
export function StatusFields({ targets }: { targets: LeadStatus[] }) {
  const [to, setTo] = useState<string>("");
  const ids = { to: useId(), reason: useId(), detail: useId() };
  const kind = targets.includes(to as LeadStatus) ? reasonKindFor(to as LeadStatus) : null;
  const options = kind === "rejection" ? REJECTION_OPTIONS : LOSS_OPTIONS;

  return (
    <>
      <div>
        <label htmlFor={ids.to} className="label">
          Nouveau statut
        </label>
        <select id={ids.to} name="to" className="control" required value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="" disabled>
            Choisir…
          </option>
          {targets.map((s) => (
            <option key={s} value={s}>
              {LEAD_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
      </div>
      {kind ? (
        <>
          <div>
            <label htmlFor={ids.reason} className="label">
              Motif {kind === "rejection" ? "du rejet" : "de la perte"}
              <span className="field-required" aria-hidden="true">
                *
              </span>
            </label>
            <select
              id={ids.reason}
              name={kind === "rejection" ? "rejectionReason" : "lossReason"}
              className="control"
              required
              defaultValue=""
            >
              <option value="" disabled>
                Choisir…
              </option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={ids.detail} className="label">
              Précision <span className="field-optional">(facultatif)</span>
            </label>
            <textarea id={ids.detail} name="detail" className="control" rows={2} maxLength={500} />
          </div>
        </>
      ) : null}
    </>
  );
}
