"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { AgendaError, createAppointment, parseSlot, setAppointmentStatus, updateAppointment, type AgendaConflict, type AppointmentInput } from "@/lib/agenda";
import { runAction } from "@/lib/dashboard/actions";
import { actionError, actionOk, requirePermission, type ActionResult, type ActionState } from "@/lib/dashboard/context";
import { formatTime } from "@/lib/dashboard/format";
import type { AppointmentKind } from "@/lib/domain";
import { getSetting } from "@/lib/settings";

/**
 * Agenda : chaque action exige `agenda:manage` (propriétaire et employés, dont les assistants à
 * distance) ; la modification d'un rendez-vous précis et le lien vers une demande sont revérifiés
 * dans src/lib/agenda.
 */

function text(form: FormData, key: string): string {
  return String(form.get(key) ?? "").trim();
}

async function readForm(form: FormData): Promise<{ input: AppointmentInput } | { failure: ActionResult }> {
  const { fuseau } = await getSetting(getDb(), "horaires");
  const slot = parseSlot({ date: text(form, "date"), start: text(form, "debut"), end: text(form, "fin") }, fuseau);
  if ("error" in slot) return { failure: actionError(slot.error, { [slot.field]: slot.error }) };
  return {
    input: {
      // Type, titre, personne et longueurs sont validés par le schéma Zod de src/lib/agenda.
      kind: text(form, "type") as AppointmentKind,
      title: text(form, "titre"),
      ...slot,
      assigneeId: text(form, "personne"),
      leadId: text(form, "leadId") || null,
      place: text(form, "lieu") || null,
      notes: text(form, "notes") || null,
    },
  };
}

function conflictMessage(conflicts: AgendaConflict[]): string {
  const list = conflicts
    .slice(0, 3)
    .map((c) => `${c.label} (${formatTime(c.startsAt)}–${formatTime(c.endsAt)})`)
    .join(" ; ");
  return `Cette personne est déjà prise sur ce créneau : ${list}. Changez l'heure ou la personne, ou cochez « Enregistrer quand même ».`;
}

function refresh(appointmentId: string, leadId: string | null): void {
  revalidatePath("/agenda");
  revalidatePath(`/agenda/${appointmentId}`);
  if (leadId) revalidatePath(`/leads/${leadId}`);
}

function known(err: unknown): ActionResult | null {
  return err instanceof AgendaError ? actionError(err.message) : null;
}

/** Noter un rendez-vous (page Agenda ou fiche d'une demande). */
export async function createAppointmentAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("agenda:manage");
  return runAction("agenda.creer", async () => {
    const read = await readForm(form);
    if ("failure" in read) return read.failure;
    try {
      const result = await createAppointment(getDb(), user, read.input, { force: form.get("forcer") === "on" });
      if (result.kind === "conflicts") return actionError(conflictMessage(result.conflicts));
      refresh(result.appointment.id, result.appointment.leadId);
      return actionOk("Rendez-vous noté dans l'agenda.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

/** Déplacer ou modifier un rendez-vous prévu. */
export async function updateAppointmentAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("agenda:manage");
  return runAction("agenda.modifier", async () => {
    const read = await readForm(form);
    if ("failure" in read) return read.failure;
    try {
      const result = await updateAppointment(getDb(), user, text(form, "id"), read.input, { force: form.get("forcer") === "on" });
      if (result.kind === "conflicts") return actionError(conflictMessage(result.conflicts));
      refresh(result.appointment.id, result.appointment.leadId);
      return actionOk("Rendez-vous modifié.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}

/** Marquer un rendez-vous comme fait, ou l'annuler. */
export async function appointmentStatusAction(_prev: ActionState, form: FormData): Promise<ActionResult> {
  const user = await requirePermission("agenda:manage");
  return runAction("agenda.statut", async () => {
    const status = text(form, "statut");
    if (status !== "fait" && status !== "annule") return actionError("Action inconnue.");
    const id = text(form, "id");
    try {
      await setAppointmentStatus(getDb(), user, id, status);
      refresh(id, text(form, "leadId") || null);
      return actionOk(status === "fait" ? "Rendez-vous marqué comme fait." : "Rendez-vous annulé : le créneau est libéré.");
    } catch (err) {
      return known(err) ?? Promise.reject(err);
    }
  });
}
