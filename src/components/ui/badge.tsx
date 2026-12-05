import type { ReactNode } from "react";
import { LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/domain";
import { cn } from "./cn";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger" | "brand";

export function Badge({
  tone = "neutral",
  dot,
  className,
  children,
}: {
  tone?: BadgeTone;
  /** Pastille de couleur devant le texte. */
  dot?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span className={cn("badge", tone !== "neutral" && `badge-${tone}`, className)}>
      {dot ? <span className="badge-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/** Couleur de chaque statut de demande (le libellé porte le sens, la couleur aide à repérer). */
export const LEAD_STATUS_TONES: Record<LeadStatus, BadgeTone> = {
  nouveau: "info",
  a_completer: "warning",
  qualifie: "brand",
  devis_a_valider: "warning",
  devis_valide: "info",
  contacte: "info",
  visite_prevue: "info",
  signe: "success",
  perdu: "neutral",
  rejete: "danger",
};

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  return (
    <Badge tone={LEAD_STATUS_TONES[status]} dot className={className}>
      {LEAD_STATUS_LABELS[status]}
    </Badge>
  );
}
