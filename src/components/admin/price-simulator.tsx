"use client";

/**
 * Simulateur de devis (Réglages > Grille tarifaire) : le VRAI moteur de prix (`priceWindows`,
 * fonction pure), exécuté dans le navigateur avec la grille et les réglages enregistrés.
 * Sert à vérifier la grille sur des cas réels avant le premier devis ; rien n'est enregistré.
 */
import { useMemo, useState } from "react";
import {
  SOILING_LEVELS,
  SOILING_LEVEL_LABELS,
  WINDOW_EXTRAS_BY_PLACE,
  WINDOW_EXTRA_LABELS,
  WINDOW_VERANDAS,
  WINDOW_VERANDA_LABELS,
  WINDOW_FREQUENCIES,
  WINDOW_FREQUENCY_LABELS,
  WINDOW_HEIGHTS,
  WINDOW_HEIGHT_LABELS,
  WINDOW_ITEMS_BY_PLACE,
  WINDOW_ITEM_LABELS,
  WINDOW_PLACE_LABELS,
  WINDOW_PLACE_SERVICE,
  WINDOW_SIDES,
  WINDOW_SIDES_LABELS,
  type SoilingLevel,
  type WindowDetails,
  type WindowExtra,
  type WindowVeranda,
  type WindowFrequency,
  type WindowHeight,
  type WindowItem,
  type WindowPlace,
  type WindowSides,
} from "@/lib/domain";
import { priceWindows, type PricingConfig } from "@/lib/pricing/engine";
import { formatEuros } from "@/lib/pricing/money";
import type { WelcomeOfferSettings } from "@/lib/pricing/welcome";
import type { StoredWindowGrid } from "@/lib/pricing/window-grid";

export function PriceSimulator({
  places,
  grids,
  config,
  welcome,
}: {
  places: readonly WindowPlace[];
  /** Grille active par prestation de vitres (null : aucune). */
  grids: Partial<Record<string, StoredWindowGrid | null>>;
  config: PricingConfig;
  /** Réglage de l'offre de bienvenue (appliquée si « Nouveau client » est coché). */
  welcome: WelcomeOfferSettings;
}) {
  const [place, setPlace] = useState<WindowPlace>(places[0] ?? "maison");
  const [counts, setCounts] = useState<Partial<Record<WindowItem, number>>>({ fenetres: 8, baies: 2 });
  const [sides, setSides] = useState<WindowSides>("les_deux");
  const [height, setHeight] = useState<WindowHeight>("plain_pied");
  const [soiling, setSoiling] = useState<SoilingLevel>("standard");
  const [frequency, setFrequency] = useState<WindowFrequency>("une_fois");
  const [extras, setExtras] = useState<WindowExtra[]>([]);
  const [veranda, setVeranda] = useState<WindowVeranda>("parois");
  const [floor, setFloor] = useState(3);
  const [elevator, setElevator] = useState(false);
  const [distance, setDistance] = useState("8");
  const [pro, setPro] = useState(false);
  const [newClient, setNewClient] = useState(welcome.active);

  const service = WINDOW_PLACE_SERVICE[place];
  const items = WINDOW_ITEMS_BY_PLACE[place];
  const placeExtras = WINDOW_EXTRAS_BY_PLACE[place];

  const result = useMemo(() => {
    const details: WindowDetails = {
      lieu: place,
      quantites: Object.fromEntries(items.map((i) => [i, counts[i] ?? 0])),
      cotes: sides,
      hauteur: place === "appartement" ? undefined : height,
      frequence: frequency,
      options: extras.filter((e) => placeExtras.includes(e)),
      veranda,
    };
    const km = Number(distance.replace(",", "."));
    // Dates de l'offre ignorées ici : le simulateur montre le prix « si l'offre s'applique ».
    const offerApplies = newClient && welcome.active && welcome.remiseBp > 0 && welcome.lieux.includes(place);
    return priceWindows(
      {
        service,
        clientType: pro || place === "commerce" || place === "copropriete" ? "pro" : "particulier",
        details,
        soilingLevel: soiling,
        floor: place === "appartement" ? floor : null,
        hasElevator: place === "appartement" ? elevator : null,
        distanceKm: distance.trim() === "" || !Number.isFinite(km) ? null : km,
        welcomeOffer: offerApplies ? { remiseBp: welcome.remiseBp, libelle: welcome.libelle } : null,
      },
      grids[service] ?? null,
      config,
    );
  }, [place, items, counts, sides, height, frequency, extras, veranda, placeExtras, distance, service, pro, soiling, floor, elevator, grids, config, newClient, welcome]);

  const select = "control h-11";

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Lieu</span>
            <select className={select} value={place} onChange={(e) => setPlace(e.target.value as WindowPlace)}>
              {places.map((p) => (
                <option key={p} value={p}>
                  {WINDOW_PLACE_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Distance (km)</span>
            <input className="control h-11" inputMode="decimal" value={distance} onChange={(e) => setDistance(e.target.value)} />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <label key={item} className="block">
              <span className="label">{WINDOW_ITEM_LABELS[item]}</span>
              <input
                className="control h-11"
                type="number"
                min={0}
                max={500}
                value={counts[item] ?? 0}
                onChange={(e) => setCounts((c) => ({ ...c, [item]: Math.max(0, Math.min(500, Math.trunc(Number(e.target.value) || 0))) }))}
              />
            </label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Côtés</span>
            <select className={select} value={sides} onChange={(e) => setSides(e.target.value as WindowSides)}>
              {WINDOW_SIDES.map((s) => (
                <option key={s} value={s}>
                  {WINDOW_SIDES_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          {place === "appartement" ? (
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="label">Étage</span>
                <input className="control h-11" type="number" min={0} max={50} value={floor} onChange={(e) => setFloor(Math.max(0, Math.trunc(Number(e.target.value) || 0)))} />
              </label>
              <label className="flex items-end gap-2 pb-3 text-sm">
                <input type="checkbox" checked={elevator} onChange={(e) => setElevator(e.target.checked)} className="size-4" />
                Ascenseur
              </label>
            </div>
          ) : (
            <label className="block">
              <span className="label">Hauteur</span>
              <select className={select} value={height} onChange={(e) => setHeight(e.target.value as WindowHeight)}>
                {WINDOW_HEIGHTS.map((h) => (
                  <option key={h} value={h}>
                    {WINDOW_HEIGHT_LABELS[h]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block">
            <span className="label">Salissure</span>
            <select className={select} value={soiling} onChange={(e) => setSoiling(e.target.value as SoilingLevel)}>
              {SOILING_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {SOILING_LEVEL_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Fréquence</span>
            <select className={select} value={frequency} onChange={(e) => setFrequency(e.target.value as WindowFrequency)}>
              {WINDOW_FREQUENCIES.map((f) => (
                <option key={f} value={f}>
                  {WINDOW_FREQUENCY_LABELS[f]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {placeExtras.map((extra) => (
            <label key={extra} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4"
                checked={extras.includes(extra)}
                onChange={(e) => setExtras((list) => (e.target.checked ? [...list, extra] : list.filter((x) => x !== extra)))}
              />
              {WINDOW_EXTRA_LABELS[extra]}
            </label>
          ))}
          {extras.includes("veranda") && placeExtras.includes("veranda") ? (
            <select className={select} aria-label="Véranda" value={veranda} onChange={(e) => setVeranda(e.target.value as WindowVeranda)}>
              {WINDOW_VERANDAS.map((v) => (
                <option key={v} value={v}>
                  Véranda : {WINDOW_VERANDA_LABELS[v].toLowerCase()}
                </option>
              ))}
            </select>
          ) : null}
          {place === "maison" || place === "appartement" ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4" checked={pro} onChange={(e) => setPro(e.target.checked)} />
              Client professionnel
            </label>
          ) : null}
          {welcome.active ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="size-4" checked={newClient} onChange={(e) => setNewClient(e.target.checked)} />
              Nouveau client (offre de bienvenue)
            </label>
          ) : null}
        </div>
      </div>

      <div aria-live="polite" className="rounded-card border border-border bg-muted/40 p-4">
        {result.kind === "visite" ? (
          <div className="space-y-2">
            <p className="font-semibold">Visite nécessaire : aucun montant n&apos;est proposé au client.</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {result.reasons.map((r) => (
                <li key={r.code + r.detail}>{r.detail}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-3">
            <table className="w-full text-sm">
              <tbody>
                {result.lines.map((l, i) => (
                  <tr key={`${l.code}-${i}`} className="border-b border-border align-top">
                    <td className="py-1.5 pr-3">
                      {l.label}
                      {l.quantity !== null && l.unitPriceCents !== null ? (
                        <span className="block text-xs text-muted-foreground">
                          {l.quantity} × {formatEuros(l.unitPriceCents)}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{formatEuros(l.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between font-semibold">
                <dt>Total HT</dt>
                <dd className="tabular-nums">{formatEuros(result.totalHtCents)}</dd>
              </div>
              {result.vatRateBp !== null ? (
                <div className="flex justify-between">
                  <dt>TVA ({result.vatRateBp / 100} %)</dt>
                  <dd className="tabular-nums">{formatEuros(result.vatCents)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between font-semibold">
                <dt>Total TTC</dt>
                <dd className="tabular-nums">{formatEuros(result.totalTtcCents)}</dd>
              </div>
              {result.taxCredit ? (
                <div className="flex justify-between text-success-strong">
                  <dt>Après crédit d&apos;impôt</dt>
                  <dd className="tabular-nums">{formatEuros(result.taxCredit.resteAChargeCents)}</dd>
                </div>
              ) : null}
            </dl>
            {result.vatMention ? <p className="text-xs text-muted-foreground">{result.vatMention}</p> : null}
            {result.followingPassages ? <p className="text-sm">{result.followingPassages.mention}</p> : null}
            <p className="text-sm">
              Temps de travail : {formatMinutes(result.estimatedMinutes)} · {result.agentsCount > 1 ? `${result.agentsCount} personnes, ${formatMinutes(result.onSiteMinutes)} sur place` : "1 personne"}
            </p>
            {result.belowCost ? (
              <p className="rounded-card border border-danger bg-danger-soft px-3 py-2 text-sm text-danger-strong">
                Sous le coût : moins de {formatEuros(config.plancherHoraireCents)} HT par heure de travail.
              </p>
            ) : null}
          </div>
        )}
        {result.assumptions.length > 0 ? (
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            {result.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h} h${m > 0 ? ` ${String(m).padStart(2, "0")}` : ""}` : `${m} min`;
}
