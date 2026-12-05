"use client";

/**
 * Champ photo d'une intervention (téléphone : appareil photo ou galerie). Les photos sont
 * réduites dans le navigateur avant l'envoi (une photo de téléphone dépasse souvent la limite
 * d'un envoi) ; le serveur refait tous les contrôles.
 */
import { useState } from "react";
import { replaceInputFiles, shrinkPhoto } from "@/components/site/shrink-photo";

export function JobPhotoInput({ id, label }: { id: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  return (
    <div className="flex flex-col gap-1 text-sm">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        name="photos"
        type="file"
        accept="image/*"
        multiple
        className="control"
        onChange={async (e) => {
          const input = e.currentTarget;
          const selected = Array.from(input.files ?? []).slice(0, 6);
          setBusy(true);
          const shrunk = await Promise.all(selected.map(shrinkPhoto));
          replaceInputFiles(input, shrunk);
          setCount(shrunk.length);
          setBusy(false);
        }}
      />
      <span className="field-hint">{busy ? "Préparation des photos…" : count > 0 ? `${count} photo(s) prête(s) à envoyer` : "6 photos au plus par envoi."}</span>
    </div>
  );
}
