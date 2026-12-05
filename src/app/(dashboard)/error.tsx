"use client";

import { useEffect } from "react";
import { Alert } from "@/components/ui/feedback";
import { Button, ButtonLink } from "@/components/ui/button";
import { captureError } from "@/lib/observability";

/** Erreur inattendue dans une page du tableau de bord : signalée (masquée), puis proposition de réessayer. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    captureError(error, { source: "tableau-de-bord" });
  }, [error]);

  return (
    <div className="page-container" data-size="narrow">
      <Alert tone="danger" title="Cette page n'a pas pu s'afficher.">
        Réessayez dans un instant. Si le problème continue, l&apos;erreur a été signalée et sera examinée.
      </Alert>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" onClick={reset}>
          Réessayer
        </Button>
        <ButtonLink href="/pipeline">Retour au pipeline</ButtonLink>
      </div>
    </div>
  );
}
