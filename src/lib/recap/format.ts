import { z } from "zod";
import { formatAiCost, LEAD_SOURCE_LABELS } from "@/lib/dashboard/format";
import { isServiceKey, LEAD_STATUS_LABELS, SERVICES } from "@/lib/domain";
import { CALL_REASONS, type MorningRecapData, type RecapCallLead, type RecapLead } from "./collect";
import type { RecapPrefs, RecapSlot } from "./schedule";

/**
 * Mise en forme de l'email récapitulatif (fonctions PURES) : objet, texte brut et HTML.
 * Chaque valeur venant de la base est échappée dans le HTML ; de chaque demande, seulement le
 * prénom, la prestation, le statut et le lien (règle SPEC des notifications internes).
 */

export type RecapEmail = {
  subject: string;
  text: string;
  html: string;
  /** Résumé sans nom ni lien (comptes seulement) : c'est lui qui est gardé dans `messages`. */
  summary: string;
};

export type RecapFormatOptions = {
  companyName: string;
  appUrl: string;
  slot: RecapSlot;
  prefs: RecapPrefs;
  /** Aperçu dans le tableau de bord : bandeau « non envoyé ». */
  preview?: boolean;
};

const SETTINGS_PATH = "/reglages?onglet=notifications";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n > 1 ? many : one}`;
}

function serviceText(service: string | null): string {
  if (!service) return "Prestation à préciser";
  return isServiceKey(service) ? SERVICES[service].label : "Autre service";
}

function dayLabel(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("fr-FR", { timeZone, weekday: "long", day: "numeric", month: "long" }).format(instant);
}

function dayTimeLabel(instant: Date, timeZone: string): string {
  const time = new Intl.DateTimeFormat("fr-FR", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(instant);
  return `${dayLabel(instant, timeZone)} à ${time}`;
}

type Line = { label: string; detail: string; path: string };

function newLeadLine(lead: RecapLead): Line {
  return {
    label: lead.firstName ?? "Sans prénom",
    detail: `${serviceText(lead.service)} · ${LEAD_STATUS_LABELS[lead.status]} · ${LEAD_SOURCE_LABELS[lead.source]}`,
    path: `/leads/${lead.id}`,
  };
}

function callLine(lead: RecapCallLead): Line {
  return {
    label: lead.firstName ?? "Sans prénom",
    detail: `${serviceText(lead.service)} · ${CALL_REASONS[lead.reason]}`,
    path: `/leads/${lead.id}`,
  };
}

type Section = {
  title: string;
  /** Phrase sous le titre (compte, explication). */
  intro: string;
  lines: Line[];
  /** Lien de la rubrique (« tout voir »). */
  link: { label: string; path: string } | null;
};

function more(total: number, shown: number): string {
  return total > shown ? ` (${shown} premières ci-dessous)` : "";
}

function buildSections(data: MorningRecapData): Section[] {
  const { pendingApprovals, newLeads, toCall, agentErrors, aiBudget } = data;
  const percent = aiBudget.capMicroEur > 0 ? Math.round((aiBudget.spentMicroEur * 100) / aiBudget.capMicroEur) : 100;
  return [
    {
      title: "À valider",
      intro:
        pendingApprovals === 0
          ? "Aucun message en attente de validation."
          : `${plural(pendingApprovals, "élément attend", "éléments attendent")} votre validation avant de partir.`,
      lines: [],
      link: pendingApprovals > 0 ? { label: "Ouvrir la file « À valider »", path: "/a-valider" } : null,
    },
    {
      title: "Nouvelles demandes",
      intro:
        newLeads.total === 0
          ? "Aucune nouvelle demande sur la période."
          : `${plural(newLeads.total, "nouvelle demande", "nouvelles demandes")}${more(newLeads.total, newLeads.items.length)}.`,
      lines: newLeads.items.map(newLeadLine),
      link: newLeads.total > 0 ? { label: "Voir le pipeline", path: "/pipeline" } : null,
    },
    {
      title: "À appeler",
      intro:
        toCall.total === 0
          ? "Aucune demande n'attend d'appel."
          : `${plural(toCall.total, "demande attend", "demandes attendent")} un appel${more(toCall.total, toCall.items.length)}.`,
      lines: toCall.items.map(callLine),
      link: null,
    },
    {
      title: "Erreurs des agents",
      intro:
        agentErrors.total === 0
          ? "Aucune erreur sur la période."
          : `${plural(agentErrors.total, "erreur", "erreurs")} : ${agentErrors.byAgent.map((a) => `${a.label} (${a.count})`).join(", ")}.`,
      lines: [],
      link: agentErrors.total > 0 ? { label: "Voir l'écran Agents", path: "/agents" } : null,
    },
    {
      title: "Coût IA du mois",
      intro: `${formatAiCost(aiBudget.spentMicroEur)} sur un plafond de ${formatAiCost(aiBudget.capMicroEur)} (${percent} %).`,
      lines: [],
      link: null,
    },
  ];
}

/** Rubriques non vides de l'objet, ex. « 3 nouvelles demandes, 2 à valider ». */
function headline(data: MorningRecapData): string {
  const parts = [
    data.newLeads.total > 0 ? plural(data.newLeads.total, "nouvelle demande", "nouvelles demandes") : null,
    data.pendingApprovals > 0 ? `${data.pendingApprovals} à valider` : null,
    data.toCall.total > 0 ? `${data.toCall.total} à appeler` : null,
    data.agentErrors.total > 0 ? plural(data.agentErrors.total, "erreur", "erreurs") : null,
  ].filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(", ") : "rien à signaler";
}

export function buildMorningRecapEmail(data: MorningRecapData, opts: RecapFormatOptions): RecapEmail {
  const base = z.url().parse(opts.appUrl).replace(/\/+$/, "");
  const url = (path: string) => `${base}${path}`;
  const { timeZone } = opts.prefs;
  const day = dayLabel(opts.slot.scheduledAt, timeZone);
  const period = `Du ${dayTimeLabel(opts.slot.periodStart, timeZone)} au ${dayTimeLabel(opts.slot.scheduledAt, timeZone)}.`;
  const simulationNote = "Mode simulation actif : aucun message ne part aux clients.";
  const footer = "Email interne envoyé automatiquement aux propriétaires. Pour l'arrêter : Réglages, onglet Notifications.";
  const sections = buildSections(data);

  const subject = `${data.simulation ? "[SIMULATION] " : ""}Récapitulatif du ${day} : ${headline(data)}`;

  // Texte brut
  const text: string[] = [`Récapitulatif du ${day} — ${opts.companyName}`, period];
  if (opts.preview) text.unshift("APERÇU — cet email n'a pas été envoyé.", "");
  if (data.simulation) text.push("", simulationNote);
  for (const section of sections) {
    text.push("", section.title.toUpperCase(), section.intro);
    for (const line of section.lines) text.push(`- ${line.label} · ${line.detail}`, `  ${url(line.path)}`);
    if (section.link) text.push(`${section.link.label} : ${url(section.link.path)}`);
  }
  text.push("", "—", footer, url(SETTINGS_PATH));

  // HTML (styles en ligne : les messageries ignorent les feuilles de style)
  const e = escapeHtml;
  const link = (path: string, label: string) =>
    `<a href="${e(url(path))}" style="color:#1c2b3a;text-decoration:underline">${e(label)}</a>`;
  const html: string[] = [
    '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8">',
    `<title>${e(subject)}</title></head>`,
    '<body style="margin:0;padding:24px;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917;line-height:1.5">',
    '<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px">',
  ];
  if (opts.preview) {
    html.push(
      `<p style="margin:0 0 16px;padding:8px 12px;background:#e0f2fe;border-radius:6px;font-size:14px"><strong>Aperçu</strong> — cet email n'a pas été envoyé. Objet : ${e(subject)}</p>`,
    );
  }
  html.push(
    `<h1 style="margin:0 0 4px;font-size:20px">Récapitulatif du ${e(day)}</h1>`,
    `<p style="margin:0 0 16px;color:#57534e;font-size:14px">${e(opts.companyName)} · ${e(period)}</p>`,
  );
  if (data.simulation) {
    html.push(`<p style="margin:0 0 16px;padding:8px 12px;background:#fef3c7;border-radius:6px;font-size:14px">${e(simulationNote)}</p>`);
  }
  for (const section of sections) {
    html.push(
      `<h2 style="margin:20px 0 4px;font-size:16px">${e(section.title)}</h2>`,
      `<p style="margin:0 0 8px">${e(section.intro)}</p>`,
    );
    if (section.lines.length > 0) {
      html.push('<ul style="margin:0 0 8px;padding-left:20px">');
      for (const line of section.lines) {
        html.push(`<li style="margin:0 0 4px">${link(line.path, line.label)} · ${e(line.detail)}</li>`);
      }
      html.push("</ul>");
    }
    if (section.link) html.push(`<p style="margin:0 0 8px">${link(section.link.path, section.link.label)}</p>`);
  }
  html.push(
    `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #e7e5e4;color:#78716c;font-size:12px">${e(footer)} ${link(SETTINGS_PATH, "Réglages")}</p>`,
    "</div></body></html>",
  );

  const summary = [
    `Récapitulatif du ${opts.slot.date}`,
    `${data.pendingApprovals} à valider`,
    `${data.newLeads.total} nouvelle(s) demande(s)`,
    `${data.toCall.total} à appeler`,
    `${data.agentErrors.total} erreur(s) d'agent`,
  ].join(" ; ");

  return { subject, text: text.join("\n"), html: html.join(""), summary };
}
