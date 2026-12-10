/**
 * `/llms.txt` : résumé du site en Markdown pour les assistants IA (convention llmstxt.org).
 * Google a indiqué ne pas s'en servir ; d'autres assistants le lisent. Rien d'autre que ce qui
 * est déjà public sur le site. Fonction PURE (testée).
 */
import { communePath, sectorsWithPages } from "./communes";
import { mainCitiesLabel, type SiteIdentity } from "./identity";
import { offeredServicePages } from "@/content/services";
import { TAX_CREDIT_PATH, THEME_COPY, faqFor, siteTheme } from "@/content/site";
import type { SettingValue } from "@/lib/settings";
import { PRICES_PATH, euros, type PublicPrices } from "./prices";

export function buildLlmsTxt(p: {
  identity: SiteIdentity;
  siteUrl: string;
  offered: readonly string[];
  site: SettingValue<"site">;
  /** Prix publics (page Tarifs publiée), sinon rien n'est écrit sur les prix. */
  prices?: PublicPrices | null;
}): string {
  const { identity, siteUrl } = p;
  const theme = siteTheme(p.offered);
  const copy = THEME_COPY[theme];
  const where = mainCitiesLabel(identity);
  const out: string[] = [];

  out.push(`# ${identity.name} — ${copy.headline}${where ? ` à ${where}` : ""}`, "");
  const zone = [
    identity.zoneName,
    identity.radiusKm && where ? `environ ${identity.radiusKm} km autour de ${where}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  out.push(`> ${copy.lead}${zone ? ` Zone d'intervention : ${zone}.` : ""} Devis gratuit en ligne.`, "");

  out.push("## Contact", "");
  if (identity.phone) out.push(`- Téléphone : ${identity.phone}`);
  if (identity.email) out.push(`- Email : ${identity.email}`);
  out.push(`- [Demander un devis gratuit](${siteUrl}/demande)`);
  for (const profile of identity.profiles) out.push(`- [${profile.label}](${profile.url})`);
  out.push("");

  const services = offeredServicePages(p.offered);
  if (services.length > 0) {
    out.push("## Prestations", "");
    for (const s of services) out.push(`- [${s.h1}](${siteUrl}/prestations/${s.slug}) : ${s.intro}`);
    out.push("");
  }

  const prices = p.prices ?? null;
  if (prices?.particuliers) {
    // Même mention de TVA pour tous : dite une fois dans le titre ; sinon, sur chaque ligne.
    const sameTax = !prices.pros || prices.pros.taxLabel === prices.particuliers.taxLabel;
    out.push(sameTax ? `## Tarifs (${prices.particuliers.taxLabel})` : "## Tarifs", "");
    for (const table of [prices.particuliers, prices.pros]) {
      if (!table) continue;
      const who = table.audience === "particuliers" ? "Particuliers" : "Commerces et bureaux";
      const list = table.rows.map((r) => `${r.label.toLowerCase()} ${euros(r.cents)}`).join(", ");
      out.push(`- ${who}${sameTax ? "" : ` (${table.taxLabel})`} : ${list} (par vitre, intérieur et extérieur) ; minimum ${euros(table.minimumCents)} par passage.`);
    }
    if (prices.formulas.length > 0) out.push(`- Passage régulier : ${prices.formulas.map((f) => f.discountLabel).join(", ")} selon le rythme.`);
    if (prices.taxCredit) {
      const ex = prices.taxCredit.featured;
      out.push(
        `- Particuliers : crédit d'impôt de 50 % (services à la personne), dans la limite des plafonds en vigueur. Exemple : ${ex.title.toLowerCase()}, ${euros(ex.priceCents)} TTC, dont ${euros(ex.creditCents)} de crédit d'impôt.`,
        `- [Le crédit d'impôt expliqué](${siteUrl}${TAX_CREDIT_PATH})`,
      );
    }
    out.push(`- [Tous les tarifs et des exemples chiffrés](${siteUrl}${PRICES_PATH})`, "");
  }

  const sectors = sectorsWithPages(p.site);
  if (sectors.length > 0) {
    out.push("## Zone d'intervention", "");
    for (const sector of sectors) {
      out.push(`### ${sector.name}`, "");
      for (const c of sector.communes) {
        out.push(`- [Lavage de vitres ${c.inName} (${c.postcode})](${siteUrl}${communePath(c)}) : ${c.highlights.map((h) => lowerFirst(h.title)).join(", ")}`);
      }
      out.push("");
    }
  }

  out.push("## Questions fréquentes", "");
  for (const item of faqFor(theme, { taxCredit: Boolean(prices?.taxCredit) })) out.push(`- **${item.question}** ${item.answer}`);
  out.push("");
  return out.join("\n");
}

/** Première lettre en minuscule seulement (les noms propres restent intacts). */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
