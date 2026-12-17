/**
 * Grille tarifaire du lavage de vitres : un prix PAR VITRE selon le type (décision du dirigeant,
 * 5 décembre 2026), puis coefficients et majorations. Enregistrée dans `price_rules`
 * (une ligne active par prestation de vitres : `surcharges` = cette grille, `minimum_cents` =
 * minimum de facturation). AUCUN prix n'est écrit dans le code : sans grille réglée, le moteur
 * répond « visite nécessaire ».
 *
 * Types SANS Zod (chargés aussi par le simulateur dans le navigateur) ; la validation est dans
 * `window-grid-schema.ts`.
 */
import type { SoilingLevel, WindowFrequency, WindowHeight, WindowItem, WindowSides } from "@/lib/domain";

export type ArticlePrice = {
  /** Prix d'une vitre de ce type, les deux côtés, en centimes HT. */
  prixCents: number;
  /** Temps de travail pour une vitre de ce type, les deux côtés (minutes). */
  minutes: number;
};

export type WindowGrid = {
  /** Prix par type de vitre ; null = type non chiffré (visite nécessaire s'il est demandé). */
  articles: Record<WindowItem, ArticlePrice | null>;
  /** Part du prix de la vitre selon les côtés lavés (10 000 = 100 %). */
  cotesBp: Record<WindowSides, number>;
  /** Coefficient selon le dernier nettoyage / la salissure (10 000 = prix normal). */
  salissureBp: Record<SoilingLevel, number>;
  /** Majoration « petits carreaux », sur le prix des vitres (points de base). */
  petitsCarreauxBp: number;
  /** Majoration « rails et encadrements très encrassés » (l'essuyage courant est compris), sur le prix des vitres. */
  encadrementsBp: number;
  /** Forfait véranda, parois seules ; null = sur visite. */
  veranda: ArticlePrice | null;
  /** Majoration selon la hauteur (maison, commerce, copropriété) ; null = sur visite. */
  hauteurBp: Record<WindowHeight, number | null>;
  /** Appartement sans ascenseur : supplément par étage à partir de l'étage donné. */
  etageSansAscenseur: { aPartirDe: number; parEtageCents: number };
  /** Remise selon la fréquence des passages (points de base, sur le prix d'un passage). */
  frequenceRemiseBp: Record<WindowFrequency, number>;
  /** Au-delà de ce nombre de vitres : visite nécessaire (commerces, copropriétés) ; null = jamais. */
  visiteAuDelaDeVitres: number | null;
  /**
   * Majoration « fin de chantier » (traces de peinture, colle, ciment), sur le prix des vitres ;
   * elle remplace l'ajustement de salissure. Absente ou 0 : aucune majoration.
   */
  finDeChantierBp?: number;
  /** Forfait d'une véranda, parois et toit accessible, taille standard ; absent ou null : chiffré sur photos ou visite. */
  verandaToit?: ArticlePrice | null;
  /** Forfait d'une grande véranda, parois et toit accessible ; absent ou null : chiffré sur photos ou visite. */
  verandaToitGrande?: ArticlePrice | null;
  /** Minimum de facturation d'un passage unique (centimes HT) ; absent ou null : le minimum général. */
  minimumPonctuelCents?: number | null;
  /**
   * Remise de fréquence à partir du 2e passage : le 1er passage d'une formule régulière est au
   * tarif sans remise (décision du dirigeant, 8 décembre 2026). Absent ou false : dès le 1er.
   */
  remiseDesLe2ePassage?: boolean;
};

/** Grille enregistrée : la grille et le minimum de facturation (centimes HT). */
export type StoredWindowGrid = { grid: WindowGrid; minimumCents: number };
