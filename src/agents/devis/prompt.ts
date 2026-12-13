/**
 * Rédaction du pré-devis par l'IA (SPEC « Agent 2 ») : descriptif des prestations et message
 * d'accompagnement. L'IA ne calcule rien : elle reçoit les lignes et les totaux du moteur, déjà
 * formatés, et le schéma de sortie REJETTE tout texte qui cite un montant absent du moteur.
 *
 * Données envoyées : uniquement le pré-devis (prestation, lieu, lignes, totaux). Ni nom, ni
 * coordonnées, ni adresse, ni texte libre du client : aucune surface d'injection de consignes.
 * La formule d'appel et la signature sont ajoutées par le code à l'envoi (phase 2d,
 * lib/messaging), jamais par l'IA. Le message est relu et validé par une personne avant de partir.
 */
import { z } from "zod";
import { countForeignAmounts } from "./amounts";

export const REDACTION_PROMPT_VERSION = "devis-redaction-v2";

export const REDACTION_SYSTEM_PROMPT = [
  "Tu rédiges en français, pour une entreprise de lavage de vitres, deux textes à partir d'un pré-devis calculé par un logiciel.",
  "1. « descriptif » : le descriptif des prestations qui figurera sur le devis. Trois à six phrases courtes, ou une liste à tirets : ce qui sera lavé, de quels côtés, les options, et les conditions utiles (passage régulier, déplacement).",
  "2. « message » : le message d'accompagnement envoyé au client avec le devis, après relecture par l'équipe. Trois à six phrases, vouvoiement, ton aimable et professionnel.",
  "",
  "Règles impératives :",
  "- Les montants viennent uniquement du pré-devis fourni. Si tu cites un montant, recopie-le EXACTEMENT comme il est écrit (par exemple « 75,60 € »). N'arrondis pas, ne fais aucun calcul, n'invente aucun montant, aucune remise, aucun pourcentage, aucune fourchette.",
  "- Si le pré-devis est de type « visite » : n'écris AUCUN montant. Explique simplement qu'une visite sur place permettra d'établir un devis précis, et propose de convenir d'un moment ensemble.",
  "- Ne promets ni date, ni délai, ni disponibilité, ni créneau, ni résultat garanti.",
  "- Pas de formule d'appel ni de signature, pas de nom de client ni d'entreprise : elles sont ajoutées automatiquement.",
  "- Ne parle ni d'IA ni d'assistant : le message est relu puis envoyé par l'équipe, en son nom.",
  "- Pour la TVA, reprends seulement la mention fournie, s'il y en a une.",
  "- Tu réponds uniquement par l'objet JSON demandé.",
].join("\n");

/** Pré-devis tel qu'il est présenté au modèle : textes et montants déjà formatés par le code. */
export type RedactionFacts =
  | {
      type: "devis";
      prestation: string;
      lieu: string | null;
      clientele: "particulier" | "professionnel" | "non précisé";
      lignes: Array<{ libelle: string; quantite: number | null; prixUnitaire: string | null; montant: string }>;
      totalHt: string;
      tva: string | null;
      mentionTva: string | null;
      totalTtc: string;
      creditImpot: { montant: string; resteACharge: string; mention: string } | null;
      validiteJours: number;
    }
  | {
      type: "visite";
      prestation: string;
      lieu: string | null;
      clientele: "particulier" | "professionnel" | "non précisé";
      raisons: string[];
    };

export function buildRedactionUserContent(facts: RedactionFacts): string {
  return ["Voici le pré-devis (données du logiciel) :", "<pre_devis>", JSON.stringify(facts, null, 2), "</pre_devis>"].join("\n");
}

export const REDACTION_TEXT_MAX = 1_500;

/**
 * Schéma de sortie : deux textes, aucun champ de prix ni d'action. Le contrôle des montants est
 * DANS le schéma : un texte qui cite un montant absent du moteur est une sortie invalide (rejeu
 * avec une note de correction, puis abandon : l'équipe rédige elle-même).
 */
export function redactionSchema(allowedCents: ReadonlySet<number>) {
  const amountsRule =
    allowedCents.size === 0
      ? "aucun montant ne doit être cité (visite nécessaire)"
      : "montant absent du pré-devis : ne citer que les montants fournis, recopiés à l'identique";
  return z
    .object({
      descriptif: z.string().trim().min(20).max(REDACTION_TEXT_MAX).describe("Descriptif des prestations, pour le devis."),
      message: z
        .string()
        .trim()
        .min(20)
        .max(REDACTION_TEXT_MAX)
        .describe("Message d'accompagnement au client, sans formule d'appel ni signature."),
    })
    .superRefine((value, ctx) => {
      for (const field of ["descriptif", "message"] as const) {
        if (countForeignAmounts(value[field], allowedCents) > 0) ctx.addIssue({ code: "custom", path: [field], message: amountsRule });
      }
    });
}

export type RedactionOutput = z.infer<ReturnType<typeof redactionSchema>>;
