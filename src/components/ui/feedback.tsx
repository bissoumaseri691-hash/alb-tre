import type { ReactNode } from "react";
import { cn } from "./cn";
import { IconAlertTriangle, IconCheckCircle, IconInfo, IconXCircle } from "./icons";

export type AlertTone = "info" | "success" | "warning" | "danger";

const ALERT_ICONS = {
  info: IconInfo,
  success: IconCheckCircle,
  warning: IconAlertTriangle,
  danger: IconXCircle,
} as const;

/** Message encadré. `danger` est annoncé immédiatement par les lecteurs d'écran. */
export function Alert({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const Icon = ALERT_ICONS[tone];
  return (
    <div className={cn("alert", `alert-${tone}`, className)} role={tone === "danger" ? "alert" : "status"}>
      <Icon className="mt-0.5" />
      <div className="min-w-0 flex-1">
        {title ? <p className="alert-title">{title}</p> : null}
        {children ? <div className={title ? "mt-0.5" : undefined}>{children}</div> : null}
      </div>
    </div>
  );
}

/** Résultat d'une action serveur (`ActionState` de lib/dashboard/context), ou rien. */
export type ActionFeedbackState = { ok: true; message?: string } | { ok: false; error: string } | null;

/** Affiche le résultat d'une action : succès discret, ou erreur en clair. */
export function ActionFeedback({ state, className }: { state: ActionFeedbackState; className?: string }) {
  if (!state) return null;
  if (state.ok) {
    if (!state.message) return null;
    return (
      <p className={cn("inline-feedback text-success-strong", className)} role="status">
        <IconCheckCircle className="size-4" />
        {state.message}
      </p>
    );
  }
  return (
    <p className={cn("inline-feedback text-danger-strong", className)} role="alert">
      <IconXCircle className="size-4" />
      {state.error}
    </p>
  );
}
