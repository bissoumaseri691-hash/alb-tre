/**
 * Pictogrammes du tableau de bord : jeu Phosphor (dessiné par des graphistes, licence MIT), au
 * lieu des tracés fins génériques des débuts (demande du dirigeant du 8 décembre 2026 : « des
 * pictogrammes très pro, qui ne font pas IA » ; pas d'emoji).
 *
 * Trois graisses, toujours en `currentColor` (l'Encre de la charte, ou le texte du bouton) :
 * - `duotone` : les objets (menu, téléphone, agenda…), un aplat léger sous le trait ;
 * - `fill` : les états (validé, alerte, erreur, information), lisibles en petit ;
 * - `bold` : les signes d'interface (chevrons, croix, plus, coche).
 *
 * Import depuis `dist/ssr` : utilisable dans un composant serveur comme dans un composant client.
 * Décoratifs par défaut (`aria-hidden`) : le sens est porté par le texte voisin. Pour un
 * pictogramme seul dans un bouton, mettre un `aria-label` sur le BOUTON. Taille par défaut :
 * 20 px (`size-5`), modifiable avec `className="size-4"`.
 */
import {
  ArrowDown,
  ArrowSquareOut,
  ArrowUp,
  ArrowsClockwise,
  Broom,
  Buildings,
  CalendarDots,
  Camera,
  CaretDown,
  CaretLeft,
  CaretRight,
  ChartBar,
  ChatCircle,
  Coins,
  Check,
  CheckCircle,
  Clock,
  Cpu,
  DotsThree,
  Envelope,
  Faders,
  FileText,
  Funnel,
  Info,
  Kanban,
  ListChecks,
  MagnifyingGlass,
  MapPin,
  Megaphone,
  PencilSimple,
  Phone,
  Plus,
  SignOut,
  Sun,
  Trash,
  Tray,
  User,
  Users,
  Warning,
  X,
  XCircle,
} from "@phosphor-icons/react/dist/ssr";
import type { Icon as PhosphorIcon, IconWeight } from "@phosphor-icons/react";
import { cn } from "./cn";

export type IconProps = { className?: string };

function createIcon(displayName: string, Glyph: PhosphorIcon, weight: IconWeight) {
  function Icon({ className }: IconProps) {
    return <Glyph weight={weight} aria-hidden="true" focusable="false" className={cn("size-5 shrink-0", className)} />;
  }
  Icon.displayName = displayName;
  return Icon;
}

// Navigation
export const IconInbox = createIcon("IconInbox", Tray, "duotone");
export const IconColumns = createIcon("IconColumns", Kanban, "duotone");
export const IconCalendar = createIcon("IconCalendar", CalendarDots, "duotone");
export const IconSun = createIcon("IconSun", Sun, "duotone");
export const IconCoins = createIcon("IconCoins", Coins, "duotone");
export const IconBroom = createIcon("IconBroom", Broom, "duotone");
export const IconBuilding = createIcon("IconBuilding", Buildings, "duotone");
export const IconBarChart = createIcon("IconBarChart", ChartBar, "duotone");
export const IconCpu = createIcon("IconCpu", Cpu, "duotone");
export const IconSliders = createIcon("IconSliders", Faders, "duotone");
export const IconMoreHorizontal = createIcon("IconMoreHorizontal", DotsThree, "bold");
export const IconLogOut = createIcon("IconLogOut", SignOut, "regular");

// Sens de lecture et actions
export const IconChevronLeft = createIcon("IconChevronLeft", CaretLeft, "bold");
export const IconChevronRight = createIcon("IconChevronRight", CaretRight, "bold");
export const IconChevronDown = createIcon("IconChevronDown", CaretDown, "bold");
export const IconArrowUp = createIcon("IconArrowUp", ArrowUp, "bold");
export const IconArrowDown = createIcon("IconArrowDown", ArrowDown, "bold");
export const IconCheck = createIcon("IconCheck", Check, "bold");
export const IconX = createIcon("IconX", X, "bold");
export const IconPlus = createIcon("IconPlus", Plus, "bold");
export const IconSearch = createIcon("IconSearch", MagnifyingGlass, "regular");
export const IconMegaphone = createIcon("IconMegaphone", Megaphone, "duotone");
export const IconFilter = createIcon("IconFilter", Funnel, "regular");
export const IconEdit = createIcon("IconEdit", PencilSimple, "regular");
export const IconTrash = createIcon("IconTrash", Trash, "regular");
export const IconRefresh = createIcon("IconRefresh", ArrowsClockwise, "regular");
export const IconExternalLink = createIcon("IconExternalLink", ArrowSquareOut, "regular");

// États
export const IconInfo = createIcon("IconInfo", Info, "fill");
export const IconCheckCircle = createIcon("IconCheckCircle", CheckCircle, "fill");
export const IconAlertTriangle = createIcon("IconAlertTriangle", Warning, "fill");
export const IconXCircle = createIcon("IconXCircle", XCircle, "fill");

// Métier
export const IconPhone = createIcon("IconPhone", Phone, "duotone");
export const IconMail = createIcon("IconMail", Envelope, "duotone");
export const IconMessage = createIcon("IconMessage", ChatCircle, "duotone");
export const IconClock = createIcon("IconClock", Clock, "duotone");
export const IconMapPin = createIcon("IconMapPin", MapPin, "duotone");
export const IconUser = createIcon("IconUser", User, "duotone");
export const IconUsers = createIcon("IconUsers", Users, "duotone");
export const IconCamera = createIcon("IconCamera", Camera, "duotone");
export const IconChecklist = createIcon("IconChecklist", ListChecks, "duotone");
export const IconFileText = createIcon("IconFileText", FileText, "duotone");

/** Indicateur d'attente (bouton en cours d'envoi) : animation définie par `.spinner` dans globals.css. */
export function Spinner({ className }: IconProps) {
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
    >
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  );
}
