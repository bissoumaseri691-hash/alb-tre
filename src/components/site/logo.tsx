/**
 * Logo Albâtre (charte du dirigeant, « Logo Albâtre.pdf ») redessiné en SVG : net à toute taille,
 * aucun fichier image à charger. La maison (deux pans de toit, corps plein) est traversée par la
 * « veine » dorée. Couleurs et tracé partagés avec le PDF des devis (`lib/brand/logo`).
 *
 * - `tone="ink"` : sur fond clair (corps Encre, toit Ardoise clair / Ardoise) ;
 * - `tone="paper"` : sur fond Encre (corps Albâtre, toit blanc / grège).
 *
 * Le nom affiché vient des réglages (`societe.nom`), jamais d'ici.
 */
import { cn } from "@/components/ui/cn";
import { BRAND, LOGO_MARK, LOGO_TONES, type LogoTone } from "@/lib/brand/logo";

export { BRAND, type LogoTone };

/** Proportions du dessin d'origine : 268 × 281 (toit 105, corps 176). */
export function LogoMark({ tone = "ink", className, title }: { tone?: LogoTone; className?: string; title?: string }) {
  const c = LOGO_TONES[tone];
  return (
    <svg
      viewBox={`0 0 ${LOGO_MARK.width} ${LOGO_MARK.height}`}
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      focusable="false"
    >
      <path d={LOGO_MARK.roofLeft} fill={c.roofLeft} />
      <path d={LOGO_MARK.roofRight} fill={c.roofRight} />
      <path d={LOGO_MARK.body} fill={c.body} />
      <path d={LOGO_MARK.vein} fill="none" stroke={BRAND.vein} strokeWidth={LOGO_MARK.veinWidth} />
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
  size = "default",
  className,
}: {
  name: string;
  tagline?: string | null;
  tone?: LogoTone;
  /** `header` : plus compact sur téléphone (l'en-tête tient dès 320 px), taille normale ensuite.
   *  `compact` : menu du tableau de bord et pages de connexion (un nom long passe à la ligne). */
  size?: "default" | "header" | "compact";
  className?: string;
}) {
  const header = size === "header";
  const compact = size === "compact";
  return (
    <span className={cn("inline-flex min-w-0 items-center", header || compact ? "gap-2.5 sm:gap-3" : "gap-3", className)}>
      <LogoMark tone={tone} className={compact ? "h-8 w-auto" : header ? "h-8 w-auto sm:h-9" : "h-9 w-auto"} />
      <span className="flex min-w-0 flex-col leading-none">
        <span
          className={cn(
            "font-brand font-semibold uppercase",
            header
              ? "text-[1.08rem] tracking-[0.14em] [overflow-wrap:anywhere] min-[400px]:text-[1.2rem] sm:text-[1.35rem] sm:tracking-[0.18em]"
              : compact
                ? "text-[1.05rem] leading-tight tracking-[0.14em] [overflow-wrap:anywhere]"
                : "text-[1.35rem] tracking-[0.18em]",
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
