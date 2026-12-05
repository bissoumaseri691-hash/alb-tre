"use client";

import Link from "next/link";
import { useId, useMemo, useOptimistic, useState, useTransition, type ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { IconAlertTriangle, IconCheckCircle, IconMapPin, IconXCircle } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";
import type { ActionResult } from "@/lib/dashboard/context";
import {
  LOSS_OPTIONS,
  PIPELINE_CLOSED_STATUSES,
  PIPELINE_OPEN_STATUSES,
  REJECTION_OPTIONS,
  applyMove,
  groupByStatus,
  reasonKindFor,
  type CardMove,
  type PipelineCard,
} from "@/lib/dashboard/pipeline-model";
import { LEAD_STATUSES, LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/domain";

export type MoveInput = CardMove & { rejectionReason?: string; lossReason?: string; detail?: string };

type Props = {
  cards: PipelineCard[];
  moveAction: (input: MoveInput) => Promise<ActionResult>;
};

type Feedback = { tone: "success" | "danger"; text: string } | null;

function isStatus(value: unknown): value is LeadStatus {
  return typeof value === "string" && (LEAD_STATUSES as readonly string[]).includes(value);
}

/**
 * Tableau Kanban. Deux façons de déplacer une demande : glisser la carte (souris, doigt) ou le
 * menu « Statut » de la carte (clavier, lecteur d'écran). Les colonnes interdites pour la carte
 * en mouvement sont grisées ; « Perdu » et « Rejeté » demandent un motif. Le déplacement
 * s'affiche tout de suite et revient en arrière si le serveur le refuse.
 */
export function PipelineBoard({ cards, moveAction }: Props) {
  const [optimisticCards, addMove] = useOptimistic(cards, applyMove);
  const [, startTransition] = useTransition();
  const [active, setActive] = useState<PipelineCard | null>(null);
  const [pending, setPending] = useState<{ card: PipelineCard; to: LeadStatus } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Appui long sur téléphone : un simple glissement fait défiler les colonnes.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  const groups = useMemo(() => groupByStatus(optimisticCards), [optimisticCards]);

  function commit(move: MoveInput) {
    setFeedback(null);
    startTransition(async () => {
      addMove(move);
      try {
        const result = await moveAction(move);
        setFeedback(result.ok ? (result.message ? { tone: "success", text: result.message } : null) : { tone: "danger", text: result.error });
      } catch {
        setFeedback({ tone: "danger", text: "Le changement n'a pas pu être enregistré. Réessayez." });
      }
    });
  }

  function request(card: PipelineCard, to: LeadStatus) {
    if (to === card.status) return;
    if (!card.targets.includes(to)) {
      setFeedback({
        tone: "danger",
        text: `Impossible de passer « ${card.firstName} » de « ${LEAD_STATUS_LABELS[card.status]} » à « ${LEAD_STATUS_LABELS[to]} ».`,
      });
      return;
    }
    if (reasonKindFor(to)) setPending({ card, to });
    else commit({ leadId: card.id, to });
  }

  function onDragStart(event: DragStartEvent) {
    setActive(optimisticCards.find((c) => c.id === event.active.id) ?? null);
  }

  function onDragEnd(event: DragEndEvent) {
    const card = optimisticCards.find((c) => c.id === event.active.id);
    setActive(null);
    if (!card || !event.over || !isStatus(event.over.id)) return;
    request(card, event.over.id);
  }

  const closedCount = PIPELINE_CLOSED_STATUSES.reduce((n, s) => n + groups[s].length, 0);

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActive(null)}>
      <div aria-live="polite" className="min-h-6">
        {feedback ? (
          <p
            className={cn(
              "inline-feedback mb-3",
              feedback.tone === "success" ? "text-success-strong" : "text-danger-strong",
            )}
            role={feedback.tone === "danger" ? "alert" : "status"}
          >
            {feedback.tone === "success" ? <IconCheckCircle className="size-4" /> : <IconXCircle className="size-4" />}
            {feedback.text}
          </p>
        ) : null}
      </div>

      <div className="shell-bleed flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4">
        {PIPELINE_OPEN_STATUSES.map((status) => (
          <Column key={status} status={status} cards={groups[status]} active={active} onRequest={request} />
        ))}
      </div>

      <details className="mt-4 rounded-card border border-border bg-card p-3" open={closedCount > 0 && Boolean(active)}>
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
          Demandes closes sans suite ({closedCount})
        </summary>
        <div className="mt-3 flex snap-x gap-3 overflow-x-auto pb-2">
          {PIPELINE_CLOSED_STATUSES.map((status) => (
            <Column key={status} status={status} cards={groups[status]} active={active} onRequest={request} />
          ))}
        </div>
      </details>

      <DragOverlay dropAnimation={null}>{active ? <CardBody card={active} lifted /> : null}</DragOverlay>

      <ReasonModal
        pending={pending}
        onCancel={() => setPending(null)}
        onConfirm={(reason, detail) => {
          if (!pending) return;
          const { card, to } = pending;
          setPending(null);
          commit({
            leadId: card.id,
            to,
            ...(to === "rejete" ? { rejectionReason: reason } : { lossReason: reason }),
            ...(detail ? { detail } : {}),
          });
        }}
      />
    </DndContext>
  );
}

function Column({
  status,
  cards,
  active,
  onRequest,
}: {
  status: LeadStatus;
  cards: PipelineCard[];
  active: PipelineCard | null;
  onRequest: (card: PipelineCard, to: LeadStatus) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const headingId = useId();
  const allowed = active ? active.targets.includes(status) : false;
  const refused = active !== null && active.status !== status && !allowed;

  return (
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      data-refused={refused || undefined}
      className={cn(
        "flex w-[17.5rem] shrink-0 snap-start flex-col rounded-card border bg-muted/60 p-2 transition-opacity",
        allowed ? "border-dashed border-brand-ink" : "border-border",
        allowed && isOver && "bg-brand-soft",
        refused && "opacity-45",
      )}
    >
      <h2 id={headingId} className="flex items-center justify-between px-1.5 pt-1 pb-2 text-sm font-semibold">
        <span>{LEAD_STATUS_LABELS[status]}</span>
        <span className="rounded-full bg-card px-2 text-xs font-medium text-muted-foreground tabular-nums">
          {cards.length}
        </span>
      </h2>
      <ul className="flex min-h-24 flex-col gap-2">
        {cards.map((card) => (
          <li key={card.id}>
            <DraggableCard card={card} onRequest={onRequest} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DraggableCard({ card, onRequest }: { card: PipelineCard; onRequest: (card: PipelineCard, to: LeadStatus) => void }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: card.id, disabled: card.targets.length === 0 });
  const selectId = useId();
  return (
    <div ref={setNodeRef} {...listeners} className={cn("touch-manipulation", isDragging && "opacity-40")}>
      <CardBody card={card}>
        {card.targets.length > 0 ? (
          <div className="mt-2">
            <label htmlFor={selectId} className="sr-only">
              Changer le statut de {card.firstName}
            </label>
            <select
              id={selectId}
              className="control min-h-9 py-1 text-sm"
              value={card.status}
              onChange={(e) => {
                if (isStatus(e.target.value)) onRequest(card, e.target.value);
              }}
              // Le menu ne doit pas lancer un glisser-déposer.
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              <option value={card.status}>Statut : {LEAD_STATUS_LABELS[card.status]}</option>
              {card.targets.map((to) => (
                <option key={to} value={to}>
                  → {LEAD_STATUS_LABELS[to]}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </CardBody>
    </div>
  );
}

function CardBody({ card, lifted, children }: { card: PipelineCard; lifted?: boolean; children?: ReactNode }) {
  return (
    <article
      className={cn(
        "rounded-card border border-border bg-card p-3 text-sm shadow-sm",
        card.targets.length > 0 && "cursor-grab",
        lifted && "rotate-1 cursor-grabbing shadow-lg",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <Link href={`/leads/${card.id}`} className="font-semibold text-foreground underline-offset-2 hover:underline">
          {card.firstName}
        </Link>
        {card.assignee ? (
          <span className="avatar size-7 text-[0.65rem]" title={`Assignée à ${card.assignee.name}`}>
            {card.assignee.initials}
            <span className="sr-only">Assignée à {card.assignee.name}</span>
          </span>
        ) : null}
      </div>
      <p className="mt-0.5 text-muted-foreground">{card.service}</p>
      {card.city || card.distance ? (
        <p className="mt-1 flex items-center gap-1 text-muted-foreground">
          <IconMapPin className="size-4" />
          {[card.city, card.distance].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="badge">{card.source}</span>
        {card.missingCount > 0 ? (
          <span className="badge badge-warning">
            <IconAlertTriangle className="size-3.5" />
            {card.missingCount} info{card.missingCount > 1 ? "s" : ""} manquante{card.missingCount > 1 ? "s" : ""}
          </span>
        ) : null}
        <time dateTime={card.receivedAt} className="ml-auto text-xs text-muted-foreground">
          {card.age}
        </time>
      </div>
      {children}
    </article>
  );
}

function ReasonModal({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: { card: PipelineCard; to: LeadStatus } | null;
  onCancel: () => void;
  onConfirm: (reason: string, detail: string) => void;
}) {
  const reasonId = useId();
  const detailId = useId();
  const kind = pending ? reasonKindFor(pending.to) : null;
  const options = kind === "rejection" ? REJECTION_OPTIONS : LOSS_OPTIONS;

  return (
    <Modal
      open={pending !== null}
      onClose={onCancel}
      size="sm"
      title={pending ? `Passer « ${pending.card.firstName} » en « ${LEAD_STATUS_LABELS[pending.to]} »` : ""}
    >
      {pending ? (
        <form
          className="modal-form"
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            onConfirm(String(data.get("reason") ?? ""), String(data.get("detail") ?? "").trim());
          }}
        >
          <div className="modal-body flex flex-col gap-4">
            <div>
              <label htmlFor={reasonId} className="label">
                Motif <span className="field-required" aria-hidden="true">*</span>
              </label>
              <select id={reasonId} name="reason" className="control" required defaultValue="">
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
              <label htmlFor={detailId} className="label">
                Précision <span className="field-optional">(facultatif)</span>
              </label>
              <textarea id={detailId} name="detail" className="control" maxLength={500} rows={3} />
            </div>
          </div>
          <div className="modal-footer">
            <Button onClick={onCancel}>Annuler</Button>
            <Button type="submit" variant={pending.to === "rejete" ? "danger" : "primary"}>
              Confirmer
            </Button>
          </div>
        </form>
      ) : null}
    </Modal>
  );
}

