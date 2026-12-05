import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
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
    <div lang="fr" className="flex flex-1 flex-col items-center justify-center bg-zinc-50 px-4 py-10 dark:bg-zinc-950">
      <main className="w-full max-w-sm">
        <p className="mb-6 text-center text-sm font-medium uppercase tracking-wide text-teal-800 dark:text-teal-300">
          {companyName ? `${companyName} · Espace de gestion` : "Espace de gestion"}
        </p>
        <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-zinc-200 sm:p-8 dark:bg-zinc-900 dark:ring-zinc-800">
          {children}
        </div>
      </main>
    </div>
  );
}
