/**
 * Pictogrammes du tableau de bord.
 *
 * Les repères d'objets (téléphone, agenda, corbeille, alerte…) sont de VRAIS emoji, ceux du
 * téléphone ou de l'ordinateur de la personne (demande du dirigeant du 8 décembre 2026 : les
 * dessins au trait faisaient « généré »). Seuls les signes d'interface sans équivalent (chevrons,
 * croix de fermeture, plus, coche, trois points, lien externe) restent des tracés `currentColor`.
 *
 * Décoratifs par défaut (`aria-hidden`) : le sens est porté par le texte voisin. Pour un
 * pictogramme seul dans un bouton, mettre un `aria-label` sur le BOUTON. Taille par défaut :
 * 20 px (`size-5`), modifiable avec `className="size-4"`.
 */
import type { ReactNode, SVGProps } from "react";
import { cn } from "./cn";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

function createIcon(displayName: string, paths: ReactNode) {
  function Icon({ className, ...props }: IconProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className={cn("size-5 shrink-0", className)}
        {...props}
      >
        {paths}
      </svg>
    );
  }
  Icon.displayName = displayName;
  return Icon;
}

/** Emoji du système, dans la même boîte qu'une icône (taille réglée par `.emoji-icon`, globals.css). */
function createEmoji(displayName: string, emoji: string) {
  function Icon({ className }: IconProps) {
    return (
      <span aria-hidden="true" className={cn("emoji-icon", className)}>
        {emoji}
      </span>
    );
  }
  Icon.displayName = displayName;
  return Icon;
}

// Navigation
export const IconSponge = createEmoji("IconSponge", "🧽");
export const IconBuilding = createEmoji("IconBuilding", "🏢");
export const IconInbox = createEmoji("IconInbox", "📥");
export const IconColumns = createEmoji("IconColumns", "📋");
export const IconCalendar = createEmoji("IconCalendar", "📅");
export const IconBarChart = createEmoji("IconBarChart", "📊");
export const IconCpu = createEmoji("IconCpu", "🤖");
export const IconSliders = createEmoji("IconSliders", "⚙️");
export const IconMoreHorizontal = createIcon(
  "IconMoreHorizontal",
  <>
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
    <circle cx="5" cy="12" r="1" />
  </>,
);
export const IconLogOut = createIcon(
  "IconLogOut",
  <>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
    <polyline points="16 17 21 12 16 7" />
    <line x1="21" y1="12" x2="9" y2="12" />
  </>,
);

// Sens de lecture et actions
export const IconChevronLeft = createIcon("IconChevronLeft", <polyline points="15 18 9 12 15 6" />);
export const IconChevronRight = createIcon("IconChevronRight", <polyline points="9 18 15 12 9 6" />);
export const IconChevronDown = createIcon("IconChevronDown", <polyline points="6 9 12 15 18 9" />);
export const IconArrowUp = createIcon(
  "IconArrowUp",
  <>
    <line x1="12" y1="19" x2="12" y2="5" />
    <polyline points="5 12 12 5 19 12" />
  </>,
);
export const IconArrowDown = createIcon(
  "IconArrowDown",
  <>
    <line x1="12" y1="5" x2="12" y2="19" />
    <polyline points="19 12 12 19 5 12" />
  </>,
);
export const IconCheck = createIcon("IconCheck", <polyline points="20 6 9 17 4 12" />);
export const IconX = createIcon(
  "IconX",
  <>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </>,
);
export const IconPlus = createIcon(
  "IconPlus",
  <>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </>,
);
export const IconSearch = createEmoji("IconSearch", "🔎");
export const IconMegaphone = createEmoji("IconMegaphone", "📣");
export const IconFilter = createIcon("IconFilter", <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />);
export const IconEdit = createEmoji("IconEdit", "✏️");
export const IconTrash = createEmoji("IconTrash", "🗑️");
export const IconRefresh = createEmoji("IconRefresh", "🔄");
export const IconExternalLink = createIcon(
  "IconExternalLink",
  <>
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </>,
);

// États
export const IconInfo = createEmoji("IconInfo", "ℹ️");
export const IconCheckCircle = createEmoji("IconCheckCircle", "✅");
export const IconAlertTriangle = createEmoji("IconAlertTriangle", "⚠️");
export const IconXCircle = createEmoji("IconXCircle", "❌");

// Métier
export const IconPhone = createEmoji("IconPhone", "📞");
export const IconMail = createEmoji("IconMail", "✉️");
export const IconMessage = createEmoji("IconMessage", "💬");
export const IconClock = createEmoji("IconClock", "🕒");
export const IconMapPin = createEmoji("IconMapPin", "📍");
export const IconUser = createEmoji("IconUser", "👤");
export const IconUsers = createEmoji("IconUsers", "👥");
export const IconCamera = createEmoji("IconCamera", "📷");
export const IconChecklist = createEmoji("IconChecklist", "📝");
export const IconFileText = createEmoji("IconFileText", "📄");

/** Indicateur d'attente (tourne, sauf si le système demande de réduire les animations). */
export function Spinner({ className, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      className={cn("spinner", className)}
      {...props}
    >
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  );
}
