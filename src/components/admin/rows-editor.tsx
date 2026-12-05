"use client";

import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { IconPlus, IconTrash } from "@/components/ui/icons";

export type RowsEditorColumn = {
  /** Nom du champ, répété sur chaque ligne (lu côté serveur avec `FormData.getAll`). */
  name: string;
  label: string;
  kind: "text" | "decimal" | "select";
  options?: ReadonlyArray<{ value: string; label: string }>;
  placeholder?: string;
};

/**
 * Tableau de lignes modifiables dans un formulaire (correspondance du formulaire Meta, tarifs
 * des modèles). Chaque colonne envoie un champ répété ; le serveur relit les lignes dans
 * l'ordre et ignore les lignes entièrement vides. Champs non contrôlés : rien n'est perdu en
 * cas d'erreur.
 */
export function RowsEditor({
  legend,
  hint,
  columns,
  initialRows,
  addLabel,
  gridClassName,
}: {
  legend: string;
  hint?: string;
  columns: RowsEditorColumn[];
  initialRows: string[][];
  addLabel: string;
  /** Colonnes des champs sur grand écran (classe Tailwind littérale ; le bouton de suppression est à part). */
  gridClassName: string;
}) {
  const nextKey = useRef(initialRows.length);
  const [rows, setRows] = useState(() => initialRows.map((values, key) => ({ key, values })));
  const hintId = useId();

  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={hint ? hintId : undefined}>
      <legend className="label">{legend}</legend>
      {hint ? (
        <p id={hintId} className="field-hint mt-0">
          {hint}
        </p>
      ) : null}
      <div className="hidden gap-2 text-xs font-medium text-muted-foreground sm:flex" aria-hidden="true">
        <div className={cn("grid flex-1 gap-2", gridClassName)}>
          {columns.map((c) => (
            <span key={c.name}>{c.label}</span>
          ))}
        </div>
        <span className="w-11 shrink-0" />
      </div>
      {rows.map((row, index) => (
        <div key={row.key} className="flex items-start gap-2 border-b border-border pb-2 sm:border-0 sm:pb-0">
          <div className={cn("grid min-w-0 flex-1 grid-cols-1 gap-2", gridClassName)}>
            {columns.map((c, i) => {
              const label = `${c.label}, ligne ${index + 1}`;
              const value = row.values[i] ?? "";
              if (c.kind === "select") {
                const known = c.options?.some((o) => o.value === value) ?? false;
                return (
                  <select key={c.name} name={c.name} aria-label={label} className="control" defaultValue={value}>
                    <option value="">Choisir…</option>
                    {!known && value !== "" ? <option value={value}>{value}</option> : null}
                    {c.options?.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                );
              }
              return (
                <input
                  key={c.name}
                  name={c.name}
                  aria-label={label}
                  className="control"
                  defaultValue={value}
                  placeholder={c.placeholder}
                  inputMode={c.kind === "decimal" ? "decimal" : undefined}
                  autoComplete="off"
                  spellCheck={false}
                />
              );
            })}
          </div>
          <Button
            variant="ghost"
            iconOnly
            className="shrink-0"
            aria-label={`Supprimer la ligne ${index + 1}`}
            onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
          >
            <IconTrash />
          </Button>
        </div>
      ))}
      <div>
        <Button
          size="sm"
          onClick={() => {
            const key = nextKey.current;
            nextKey.current += 1;
            setRows((current) => [...current, { key, values: columns.map(() => "") }]);
          }}
        >
          <IconPlus />
          {addLabel}
        </Button>
      </div>
    </fieldset>
  );
}
