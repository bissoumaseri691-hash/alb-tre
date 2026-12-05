import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

type Look = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Pleine largeur. */
  block?: boolean;
  /** Bouton carré ne contenant qu'une icône (prévoir un `aria-label`). */
  iconOnly?: boolean;
};

/** Classes d'un bouton (styles dans globals.css, `@layer components`). */
export function buttonClasses({ variant = "secondary", size = "md", block, iconOnly }: Look, className?: string): string {
  return cn(
    "btn",
    `btn-${variant}`,
    size === "sm" && "btn-sm",
    size === "lg" && "btn-lg",
    block && "btn-block",
    iconOnly && "btn-icon",
    className,
  );
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & Look;

/** Bouton. `type="button"` par défaut : un bouton n'envoie un formulaire que si on le demande. */
export function Button({ variant, size, block, iconOnly, className, type = "button", ...props }: ButtonProps) {
  return <button type={type} className={buttonClasses({ variant, size, block, iconOnly }, className)} {...props} />;
}

export type ButtonLinkProps = ComponentProps<typeof Link> & Look;

/** Lien présenté comme un bouton. */
export function ButtonLink({ variant, size, block, iconOnly, className, ...props }: ButtonLinkProps) {
  return <Link className={buttonClasses({ variant, size, block, iconOnly }, className)} {...props} />;
}
