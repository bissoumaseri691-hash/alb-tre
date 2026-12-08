/**
 * Navigation du tableau de bord (fonctions pures, testées). Le menu n'est qu'un confort :
 * chaque page revérifie le droit côté serveur.
 */
import type { Permission } from "@/lib/auth/roles";

export type NavIcon = "inbox" | "columns" | "calendar" | "users" | "chart" | "cpu" | "sliders" | "search" | "megaphone" | "broom" | "building" | "sun" | "coins";

export type NavItem = {
  href: string;
  label: string;
  icon: NavIcon;
  /** Droit nécessaire ; absent = tout utilisateur connecté. */
  permission?: Permission;
  /** Masquée pour qui a ce droit (« Ma journée » : l'accueil de qui ne voit que ses demandes). */
  exceptPermission?: Permission;
  /** Pastille du nombre de validations en attente. */
  showsPendingCount?: boolean;
};

/**
 * Ordre du menu (SPEC « Tableau de bord et validation humaine »). « Agenda » (ajout du dirigeant,
 * 7 décembre 2026) et « Contacts » (hors SPEC) passent avant Interventions : sur téléphone, le
 * propriétaire garde À valider, Pipeline, Agenda et Contacts dans la barre du bas ; l'agenda
 * montre aussi les interventions planifiées. « Ma journée » (8 décembre 2026) est l'accueil des
 * assistantes : le propriétaire garde son menu tel quel et l'ouvre par son adresse s'il le veut.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/ma-journee", label: "Ma journée", icon: "sun", exceptPermission: "leads:view_all" },
  { href: "/a-valider", label: "À valider", icon: "inbox", permission: "approvals:decide", showsPendingCount: true },
  { href: "/pipeline", label: "Pipeline", icon: "columns" },
  { href: "/agenda", label: "Agenda", icon: "calendar", permission: "agenda:manage" },
  { href: "/gains", label: "Mes gains", icon: "coins", exceptPermission: "leads:view_all" },
  { href: "/contacts", label: "Contacts", icon: "users" },
  { href: "/interventions", label: "Interventions", icon: "broom" },
  { href: "/veille", label: "Veille B2B", icon: "building", permission: "leads:view_all" },
  { href: "/publicite", label: "Publicité", icon: "megaphone", permission: "ads:decide" },
  { href: "/indicateurs", label: "Indicateurs", icon: "chart", permission: "leads:view_all" },
  { href: "/gains", label: "Rémunérations", icon: "coins", permission: "settings:edit" },
  { href: "/agents", label: "Agents", icon: "cpu", permission: "agents:toggle" },
  { href: "/reglages", label: "Réglages", icon: "sliders", permission: "settings:edit" },
];

/** Entrées visibles pour ces droits. */
export function navigationFor(permissions: readonly Permission[]): NavItem[] {
  return NAV_ITEMS.filter(
    (item) => (!item.permission || permissions.includes(item.permission)) && !(item.exceptPermission && permissions.includes(item.exceptPermission)),
  );
}

/** Accueil du tableau de bord selon les droits : le pipeline pour qui voit tout, « Ma journée » sinon. */
export function homePathFor(permissions: readonly Permission[]): string {
  return permissions.includes("leads:view_all") ? "/pipeline" : "/ma-journee";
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
