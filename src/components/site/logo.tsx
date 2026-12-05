/**
 * Logo Albâtre (charte du dirigeant, « Logo Albâtre.pdf ») redessiné en SVG : net à toute taille,
 * aucun fichier image à charger. La maison (deux pans de toit, corps plein) est traversée par la
 * « veine » dorée.
 *
 * - `tone="ink"` : sur fond clair (corps Encre, toit Ardoise clair / Ardoise) ;
 * - `tone="paper"` : sur fond Encre (corps Albâtre, toit blanc / grège).
 *
 * Le nom affiché vient des réglages (`societe.nom`), jamais d'ici.
 */
import { cn } from "@/components/ui/cn";

export const BRAND = {
  /** Encre : logo, titres, textes. */
  ink: "#1C2B3A",
  /** Ardoise : facettes, fonds secondaires. */
  slate: "#3C4956",
  /** Albâtre : fonds, papier. */
  paper: "#F3EFE7",
  /** Veine : accent, jamais en texte sur fond clair. */
  vein: "#C9A46B",
} as const;

const TONES = {
  ink: { roofLeft: "#67717C", roofRight: BRAND.slate, body: BRAND.ink },
  paper: { roofLeft: "#FFFFFF", roofRight: "#DDD6C8", body: BRAND.paper },
} as const;

export type LogoTone = keyof typeof TONES;

/** Proportions du dessin d'origine : 268 × 281 (toit 105, corps 176). */
export function LogoMark({ tone = "ink", className, title }: { tone?: LogoTone; className?: string; title?: string }) {
  const c = TONES[tone];
  return (
    <svg
      viewBox="0 0 268 281"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      focusable="false"
    >
      <polygon points="0,105 134,0 134,105" fill={c.roofLeft} />
      <polygon points="134,0 268,105 134,105" fill={c.roofRight} />
      <rect x="0" y="105" width="268" height="176" fill={c.body} />
      <path d="M0 231 C 62 222, 104 199, 152 182 S 236 158, 268 154" fill="none" stroke={BRAND.vein} strokeWidth="10" />
    </svg>
  );
}

/**
 * Logo horizontal : maison + nom (Sora, capitales espacées) + signature facultative.
 * `name` : nom commercial lu dans les réglages.
 */
export function Logo({
  name,
  tagline,
  tone = "ink",
  className,
}: {
  name: string;
  tagline?: string | null;
  tone?: LogoTone;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <LogoMark tone={tone} className="h-9 w-auto" />
      <span className="flex flex-col leading-none">
        <span
          className={cn(
            "font-display text-[1.35rem] font-semibold uppercase tracking-[0.18em]",
            tone === "ink" ? "text-[#1C2B3A]" : "text-[#F3EFE7]",
          )}
        >
          {name}
        </span>
        {tagline ? (
          <span
            className={cn(
              "mt-1.5 text-[0.6rem] font-medium uppercase tracking-[0.28em]",
              tone === "ink" ? "text-[#5B6670]" : "text-[#C9A46B]",
            )}
          >
            {tagline}
          </span>
        ) : null}
      </span>
    </span>
  );
}
