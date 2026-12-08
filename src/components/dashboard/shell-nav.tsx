"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Permission } from "@/lib/auth/roles";
import {
  IconBarChart,
  IconBroom,
  IconBuilding,
  IconCalendar,
  IconCoins,
  IconColumns,
  IconCpu,
  IconInbox,
  IconMegaphone,
  IconMoreHorizontal,
  IconSearch,
  IconSliders,
  IconSun,
  IconUsers,
} from "@/components/ui/icons";
import { activeHref, navigationFor, pendingBadgeText, splitBottomBar, type NavIcon, type NavItem } from "./navigation";

const ICONS: Record<NavIcon, typeof IconInbox> = {
  inbox: IconInbox,
  columns: IconColumns,
  calendar: IconCalendar,
  users: IconUsers,
  chart: IconBarChart,
  cpu: IconCpu,
  sliders: IconSliders,
  search: IconSearch,
  megaphone: IconMegaphone,
  broom: IconBroom,
  building: IconBuilding,
  sun: IconSun,
  coins: IconCoins,
};

type NavProps = { permissions: Permission[]; pendingApprovals: number };

function PendingBadge({ item, count }: { item: NavItem; count: number }) {
  const text = item.showsPendingCount ? pendingBadgeText(count) : null;
  if (!text) return null;
  return (
    <span className="nav-badge">
      {text}
      <span className="sr-only"> en attente</span>
    </span>
  );
}

/** Menu latéral (ordinateur). */
export function SideNav({ permissions, pendingApprovals }: NavProps) {
  const pathname = usePathname();
  const items = navigationFor(permissions);
  const active = activeHref(pathname, items);
  return (
    <nav aria-label="Navigation principale">
      <ul className="flex flex-col gap-1">
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          return (
            <li key={item.href}>
              <Link href={item.href} className="side-nav-item" aria-current={active === item.href ? "page" : undefined}>
                <Icon />
                <span className="flex-1">{item.label}</span>
                <PendingBadge item={item} count={pendingApprovals} />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Barre du bas (téléphone). */
export function BottomNav({ permissions, pendingApprovals }: NavProps) {
  const pathname = usePathname();
  const items = navigationFor(permissions);
  const active = activeHref(pathname, items);
  const { visible, more } = splitBottomBar(items);
  const moreActive = more.some((item) => item.href === active);
  return (
    <nav aria-label="Navigation principale" className="shell-bottom-nav">
      {visible.map((item) => {
        const Icon = ICONS[item.icon];
        return (
          <Link
            key={item.href}
            href={item.href}
            className="bottom-nav-item"
            aria-current={active === item.href ? "page" : undefined}
          >
            <span className="bottom-nav-icon">
              <Icon />
              <PendingBadge item={item} count={pendingApprovals} />
            </span>
            <span className="bottom-nav-label">{item.label}</span>
          </Link>
        );
      })}
      {more.length > 0 ? (
        <details className="shell-menu flex min-w-0 flex-1" key={pathname}>
          <summary className="bottom-nav-item" data-active={moreActive || undefined}>
            <span className="bottom-nav-icon">
              <IconMoreHorizontal />
            </span>
            <span className="bottom-nav-label">Plus</span>
          </summary>
          <div className="shell-menu-panel bottom-nav-more-panel">
            <ul className="flex flex-col gap-1">
              {more.map((item) => {
                const Icon = ICONS[item.icon];
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="side-nav-item"
                      aria-current={active === item.href ? "page" : undefined}
                    >
                      <Icon />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </details>
      ) : null}
    </nav>
  );
}
