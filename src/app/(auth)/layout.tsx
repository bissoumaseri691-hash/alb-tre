import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Logo } from "@/components/site/logo";
import { getDb } from "@/db";
import { loadCompanyName } from "@/lib/auth/branding";

export const metadata: Metadata = {
  title: { template: "%s · Espace de gestion", default: "Espace de gestion" },
  robots: { index: false, follow: false },
};

/** Gabarit des pages de connexion et de double facteur (centré, mobile d'abord). */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  // Rendu à la requête : sans cela, une page sans API de requête (ex. /mot-de-passe-oublie)
  // serait prérendue au build, interrogerait la base pendant le build et figerait le nom.
  await connection();
  const companyName = await loadCompanyName(getDb);
  return (
    <div lang="fr" className="flex flex-1 flex-col items-center justify-center bg-background px-4 py-10">
      <main className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          {companyName ? <Logo name={companyName} size="compact" /> : null}
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground">Espace de gestion</p>
        </div>
        <div className="rounded-2xl bg-card p-6 shadow-sm ring-1 ring-border sm:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
