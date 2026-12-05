import type { ReactNode } from "react";
import Link from "next/link";
import { BottomNav, SideNav } from "@/components/dashboard/shell-nav";
import { brandStyle, companyDisplayName } from "@/components/dashboard/brand";
import { IconLogOut } from "@/components/ui/icons";
import { getDashboardContext } from "@/lib/dashboard/context";
import { initials, userRoleLabel } from "@/lib/dashboard/format";

/**
 * Coquille du tableau de bord : menu latéral (ordinateur), barre du bas (téléphone), bandeau du
 * mode simulation. `getDashboardContext()` exige un utilisateur actif (sinon /connexion) et
 * rend tout à la requête : aucune donnée client n'est mise en cache.
 */
export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const ctx = await getDashboardContext();
  const company = companyDisplayName(ctx.company.nom);
  const userName = ctx.user.fullName?.trim() || ctx.user.email;
  const nav = { permissions: ctx.permissions, pendingApprovals: ctx.pendingApprovals };

  const accountMenu = (
    <details className="shell-menu account-menu">
      <summary className="account-trigger" aria-label="Mon compte">
        <span className="avatar">{initials(userName)}</span>
      </summary>
      <div className="shell-menu-panel account-menu-panel">
        <p className="px-2 pt-1 text-sm font-semibold text-foreground">{userName}</p>
        <p className="px-2 pb-2 text-xs text-muted-foreground">{userRoleLabel(ctx.user.role)}</p>
        <form action="/deconnexion" method="post">
          <button type="submit" className="side-nav-item w-full cursor-pointer">
            <IconLogOut />
            Se déconnecter
          </button>
        </form>
      </div>
    </details>
  );

  return (
    <div className="shell" style={brandStyle(ctx.company.couleurPrincipale)}>
      <a href="#contenu" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 btn btn-secondary">
        Aller au contenu
      </a>

      <aside className="shell-sidebar">
        <Link href="/pipeline" className="shell-brand px-2 no-underline">
          <span className="shell-brand-mark" aria-hidden="true">
            {initials(company)}
          </span>
          <span className="shell-brand-name">{company}</span>
        </Link>
        <SideNav {...nav} />
        <div className="mt-auto flex items-center gap-3 border-t border-border px-2 pt-4">
          <span className="avatar">{initials(userName)}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{userName}</p>
            <p className="text-xs text-muted-foreground">{userRoleLabel(ctx.user.role)}</p>
          </div>
          <form action="/deconnexion" method="post">
            <button type="submit" className="btn btn-ghost btn-icon" aria-label="Se déconnecter" title="Se déconnecter">
              <IconLogOut />
            </button>
          </form>
        </div>
      </aside>

      <div className="shell-column">
        <header className="shell-topbar">
          <Link href="/pipeline" className="shell-brand no-underline">
            <span className="shell-brand-mark" aria-hidden="true">
              {initials(company)}
            </span>
            <span className="shell-brand-name">{company}</span>
          </Link>
          {accountMenu}
        </header>

        {ctx.simulationGlobale ? (
          <div className="simulation-banner" role="status">
            <span className="flex-1">Mode simulation : aucun message n&apos;est réellement envoyé aux clients.</span>
            {ctx.permissions.includes("agents:toggle") ? <Link href="/agents">Gérer</Link> : null}
          </div>
        ) : null}

        <main id="contenu" tabIndex={-1} className="shell-main">
          {children}
        </main>
      </div>

      <BottomNav {...nav} />
    </div>
  );
}
