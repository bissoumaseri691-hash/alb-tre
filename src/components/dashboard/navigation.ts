/**
 * Navigation du tableau de bord (fonctions pures, testées). Le menu n'est qu'un confort :
 * chaque page revérifie le droit côté serveur.
 */
import type { Permission } from "@/lib/auth/roles";

export type NavIcon = "inbox" | "columns" | "calendar" | "users" | "chart" | "cpu" | "sliders" | "search" | "megaphone" | "sponge" | "building";

export type NavItem = {
  href: string;
  label: string;
  icon: NavIcon;
  /** Droit nécessaire ; absent = tout utilisateur connecté. */
  permission?: Permission;
  /** Pastille du nombre de validations en attente. */
  showsPendingCount?: boolean;
};

/**
 * Ordre du menu (SPEC « Tableau de bord et validation humaine »). « Agenda » (ajout du dirigeant,
 * 7 décembre 2026) et « Contacts » (hors SPEC) passent avant Interventions : sur téléphone, le
 * propriétaire garde À valider, Pipeline, Agenda et Contacts dans la barre du bas ; l'agenda
 * montre aussi les interventions planifiées.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/a-valider", label: "À valider", icon: "inbox", permission: "approvals:decide", showsPendingCount: true },
  { href: "/pipeline", label: "Pipeline", icon: "columns" },
  { href: "/agenda", label: "Agenda", icon: "calendar", permission: "agenda:manage" },
  { href: "/contacts", label: "Contacts", icon: "users" },
  { href: "/interventions", label: "Interventions", icon: "sponge" },
  { href: "/veille", label: "Veille B2B", icon: "building", permission: "leads:view_all" },
  { href: "/publicite", label: "Publicité", icon: "megaphone", permission: "ads:decide" },
  { href: "/indicateurs", label: "Indicateurs", icon: "chart", permission: "leads:view_all" },
  { href: "/agents", label: "Agents", icon: "cpu", permission: "agents:toggle" },
  { href: "/reglages", label: "Réglages", icon: "sliders", permission: "settings:edit" },
];

/** Entrées visibles pour ces droits. */
export function navigationFor(permissions: readonly Permission[]): NavItem[] {
  return NAV_ITEMS.filter((item) => !item.permission || permissions.includes(item.permission));
}

/** Vrai si `pathname` est la page de l'entrée ou l'une de ses sous-pages. */
export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Entrée active ; une fiche lead (/leads/…) appartient au pipeline. */
export function activeHref(pathname: string, items: readonly NavItem[]): string | null {
  if (isActivePath(pathname, "/leads")) return items.some((i) => i.href === "/pipeline") ? "/pipeline" : null;
  return items.find((item) => isActivePath(pathname, item.href))?.href ?? null;
}

/** Barre du bas (téléphone) : au plus 5 cases ; au-delà, les dernières entrées vont dans « Plus ». */
export const BOTTOM_BAR_SLOTS = 5;

export function splitBottomBar(items: readonly NavItem[]): { visible: NavItem[]; more: NavItem[] } {
  if (items.length <= BOTTOM_BAR_SLOTS) return { visible: [...items], more: [] };
  return { visible: items.slice(0, BOTTOM_BAR_SLOTS - 1), more: items.slice(BOTTOM_BAR_SLOTS - 1) };
}

/** Texte de la pastille (« 99+ » au-delà de 99) ; null quand il n'y a rien en attente. */
export function pendingBadgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? "99+" : String(Math.floor(count));
}
