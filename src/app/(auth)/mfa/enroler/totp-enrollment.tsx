"use client";

import Image from "next/image";
import { useActionState } from "react";
import { FormError, SubmitButton } from "../../_components/ui";
import { confirmEnrollmentAction, startEnrollmentAction, type CodeState, type EnrollmentState } from "../actions";
import { CodeField } from "../code-field";

const initialEnrollment: EnrollmentState = { status: "idle" };
const initialCode: CodeState = { error: null };

/** Secret lisible : groupes de 4 caractères. */
function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

export function TotpEnrollment({ suivant }: { suivant: string }) {
  const [enrollment, startAction, starting] = useActionState(startEnrollmentAction, initialEnrollment);
  const [codeState, confirmAction, confirming] = useActionState(confirmEnrollmentAction, initialCode);

  if (enrollment.status !== "ready") {
    return (
      <form action={startAction} className="space-y-5">
        <input type="hidden" name="suivant" value={suivant} />
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 text-zinc-700 dark:text-zinc-300">
          <li>
            Installez une application d&apos;authentification sur votre téléphone (Google Authenticator,
            Microsoft Authenticator, 1Password, Aegis…).
          </li>
          <li>Affichez le QR code ci-dessous et scannez-le avec cette application.</li>
          <li>Saisissez le code à 6 chiffres qu&apos;elle affiche.</li>
        </ol>
        {enrollment.status === "error" ? <FormError message={enrollment.error} /> : null}
        <SubmitButton pending={starting} pendingLabel="Préparation…">
          Afficher le QR code
        </SubmitButton>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <figure className="flex flex-col items-center gap-3">
        <div className="rounded-xl bg-white p-3 ring-1 ring-zinc-200">
          <Image
            src={enrollment.qrCodeDataUrl}
            alt="QR code à scanner avec votre application d'authentification"
            width={208}
            height={208}
            unoptimized
          />
        </div>
        <figcaption className="text-center text-sm text-zinc-600 dark:text-zinc-400">
          Scannez ce QR code avec votre application d&apos;authentification.
        </figcaption>
      </figure>

      <details className="rounded-lg border border-zinc-200 p-3 text-sm dark:border-zinc-800">
        <summary className="cursor-pointer font-medium text-zinc-800 dark:text-zinc-200">
          Impossible de scanner ? Saisir la clé manuellement
        </summary>
        <p className="mt-2 text-zinc-600 dark:text-zinc-400">
          Dans l&apos;application, choisissez « Saisir une clé » (type : basé sur le temps) puis recopiez :
        </p>
        <code
          className="mt-2 block break-all rounded-md bg-zinc-100 px-3 py-2 font-mono text-base tracking-wider text-zinc-900 select-all dark:bg-zinc-800 dark:text-zinc-50"
          aria-label="Clé secrète"
        >
          {groupSecret(enrollment.secret)}
        </code>
        <p className="mt-2 text-xs text-zinc-500">Ne communiquez jamais cette clé : elle donne accès à votre compte.</p>
      </details>

      <form action={confirmAction} className="space-y-5">
        <input type="hidden" name="suivant" value={suivant} />
        <input type="hidden" name="factorId" value={enrollment.factorId} />
        <FormError message={codeState.error} />
        <CodeField error={Boolean(codeState.error)} />
        <SubmitButton pending={confirming} pendingLabel="Vérification…">
          Activer la double authentification
        </SubmitButton>
      </form>
    </div>
  );
}
