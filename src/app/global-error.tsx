"use client";

import { useEffect } from "react";

/**
 * Erreur dans la mise en page racine : remplace tout le document, donc définit ses
 * propres <html> et <body>, et n'utilise pas globals.css (styles en ligne).
 * Props vérifiées dans Next.js 16.4 : `error` (valeur levée) et `retry`.
 * En production, le message des erreurs serveur est générique : seul `digest`
 * permet de retrouver l'erreur dans les journaux et dans Sentry.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  // Module de suivi chargé seulement en cas d'erreur : il ne pèse pas sur les autres pages.
  useEffect(() => {
    void import("@/lib/observability").then(({ captureError }) => captureError(error, { source: "global-error" }));
  }, [error]);

  const digest =
    typeof error === "object" && error !== null && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  return (
    <html lang="fr">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#f8fafc",
          color: "#0f172a",
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif',
        }}
      >
        <title>Erreur inattendue</title>
        <main style={{ maxWidth: 480, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 12px" }}>Une erreur inattendue est survenue</h1>
          <p style={{ color: "#475569", lineHeight: 1.5, margin: "0 0 20px" }}>
            L&apos;incident a été signalé. Vous pouvez réessayer ; si le problème persiste, réessayez dans
            quelques minutes.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              minHeight: 44,
              padding: "8px 20px",
              border: 0,
              borderRadius: 10,
              background: "#0f766e",
              color: "#ffffff",
              fontSize: 15,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Réessayer
          </button>
          {digest ? (
            <p style={{ color: "#64748b", fontSize: 12, marginTop: 20 }}>Référence : {digest}</p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
