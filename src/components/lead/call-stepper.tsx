"use client";

/**
 * Étapes du « Mode appel » : une seule étape à l'écran, de gros boutons Précédent / Suivant, les
 * flèches du clavier, et la liste des étapes toujours visible pour savoir où l'on en est.
 * Les contenus arrivent déjà rendus par le serveur (script rempli, prix, créneaux).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";

export type CallStepView = { id: string; title: string; time: string; goal: string; content: ReactNode };

export function CallStepper({ steps }: { steps: CallStepView[] }) {
  const [index, setIndex] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const last = steps.length - 1;

  function go(next: number) {
    moved.current = true;
    setIndex(Math.max(0, Math.min(last, next)));
  }

  // Après un changement d'étape : le titre reprend le focus (lecteurs d'écran, clavier).
  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [index]);

  // Flèches gauche / droite, sauf pendant la saisie d'un champ.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "ArrowRight") {
        moved.current = true;
        setIndex((i) => Math.min(last, i + 1));
      } else if (event.key === "ArrowLeft") {
        moved.current = true;
        setIndex((i) => Math.max(0, i - 1));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [last]);

  const step = steps[index];
  return (
    <div className="call-stepper">
      <ol className="call-steps" aria-label="Étapes de l'appel">
        {steps.map((s, i) => (
          <li key={s.id}>
            <button
              type="button"
              className="call-step-tab"
              data-state={i === index ? "current" : i < index ? "done" : "todo"}
              aria-current={i === index ? "step" : undefined}
              onClick={() => go(i)}
            >
              <span className="call-step-number" aria-hidden="true">
                {i < index ? "✓" : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block truncate font-semibold">{s.title}</span>
                <span className="block text-xs opacity-75">{s.time}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>

      <section className="card call-panel" aria-labelledby="call-step-title">
        <p className="page-eyebrow">
          Étape {index + 1} sur {steps.length} · {step.time}
        </p>
        <h2 id="call-step-title" ref={heading} tabIndex={-1} className="call-panel-title">
          {step.title}
        </h2>
        <p className="text-sm text-muted-foreground">{step.goal}</p>
        {/* Toutes les étapes restent dans la page (les formulaires gardent leur saisie) ; une seule est visible. */}
        {steps.map((s, i) => (
          <div key={s.id} hidden={i !== index} className="mt-5 flex flex-col gap-5">
            {s.content}
          </div>
        ))}
        <div className="mt-6 flex items-center justify-between gap-3 border-t border-border pt-4">
          <button type="button" className="btn btn-secondary" onClick={() => go(index - 1)} disabled={index === 0}>
            ← Précédent
          </button>
          {index < last ? (
            <button type="button" className="btn btn-primary btn-lg" onClick={() => go(index + 1)}>
              Suivant : {steps[index + 1].title} →
            </button>
          ) : (
            <span className="text-sm text-muted-foreground">Dernière étape : notez l&apos;appel ci-dessus.</span>
          )}
        </div>
      </section>
    </div>
  );
}

/** Bouton « Copier » d'un message type. */
export function CopyButton({ text, label = "Copier" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
    >
      <span aria-live="polite">{copied ? "Copié ✓" : label}</span>
    </button>
  );
}

/**
 * Résultat de l'appel : un clic choisit l'issue et prépare le début de la note ; la personne
 * complète, puis enregistre (action « note d'appel » de la fiche, inchangée).
 */
export function CallOutcomeNote({ outcomes }: { outcomes: ReadonlyArray<{ id: string; label: string; note: string }> }) {
  const [choice, setChoice] = useState<string | null>(null);
  const [note, setNote] = useState("");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Résultat de l'appel">
        {outcomes.map((o) => (
          <button
            key={o.id}
            type="button"
            className="call-outcome"
            aria-pressed={choice === o.id}
            onClick={() => {
              setChoice(o.id);
              setNote(o.note);
            }}
          >
            {o.label}
          </button>
        ))}
      </div>
      <label htmlFor="call-note" className="label">
        Note d&apos;appel
      </label>
      <textarea
        id="call-note"
        name="note"
        className="control"
        rows={4}
        maxLength={5000}
        required
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Choisissez un résultat ci-dessus, puis complétez : ce qui a été dit, ce qui est convenu…"
      />
    </div>
  );
}
