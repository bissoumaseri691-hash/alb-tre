/** Site et CRM sur deux adresses (src/lib/auth/hosts.ts). */
import { describe, expect, it } from "vitest";
import { TAX_CREDIT_PATH } from "@/content/site";
import { VERANDA_PATH } from "@/content/veranda";
import { classifyPath, hostConfigFrom, routeByHost } from "./hosts";

const SITE = "https://alb-tre-nniinn.vercel.app";
const CRM = "https://albatre-crm.vercel.app";
const cfg = hostConfigFrom(SITE, CRM);

const onCrm = (pathname: string, search = "") => routeByHost(cfg, { host: "albatre-crm.vercel.app", pathname, search });
const onSite = (pathname: string, search = "") => routeByHost(cfg, { host: "alb-tre-nniinn.vercel.app", pathname, search });

describe("configuration", () => {
  it("absente, illisible ou identique au site : une seule adresse, rien ne change", () => {
    expect(hostConfigFrom(SITE, undefined)).toBeNull();
    expect(hostConfigFrom(SITE, "")).toBeNull();
    expect(hostConfigFrom(SITE, "pas une adresse")).toBeNull();
    expect(hostConfigFrom(SITE, `${SITE}/crm`)).toBeNull();
    expect(routeByHost(null, { host: "localhost:3000", pathname: "/pipeline", search: "" })).toEqual({ action: "continue", noindex: false });
    expect(cfg).toEqual({ crmHost: "albatre-crm.vercel.app", crmOrigin: CRM, siteOrigin: SITE });
  });
});

describe("classement des chemins", () => {
  it("site vitrine, CRM (connexion comprise), pages partagées", () => {
    for (const p of ["/", "/lavage-de-vitres/melun", "/prestations/coproprietes", "/tarifs", TAX_CREDIT_PATH, VERANDA_PATH, "/demande", "/demande/merci", "/mentions-legales", "/sitemap.xml", "/llms.txt"]) {
      expect(classifyPath(p), p).toBe("site");
    }
    for (const p of ["/pipeline", "/accueil", "/ma-journee", "/leads/123", "/reglages", "/veille", "/devis/abc", "/connexion", "/deconnexion", "/mfa/verifier", "/mot-de-passe-oublie", "/mot-de-passe/nouveau", "/auth/callback", "/inconnu", "/demande/../pipeline"]) {
      expect(classifyPath(p), p).toBe("crm");
    }
    for (const p of ["/api/inngest", "/api/webhooks/meta", "/api/autre", "/_next/data/x.json", "/completer", "/desinscription", "/confidentialite", "/icons/icon-192.png", "/manifest.webmanifest"]) {
      expect(classifyPath(p), p).toBe("shared");
    }
  });
});

describe("adresse du CRM", () => {
  it("l'accueil ouvre le tableau de bord ; les pages du site renvoient vers le site", () => {
    expect(onCrm("/")).toEqual({ action: "redirect", location: `${CRM}/accueil`, status: 307 });
    expect(onCrm("/lavage-de-vitres/melun", "?utm_source=x")).toEqual({ action: "redirect", location: `${SITE}/lavage-de-vitres/melun?utm_source=x`, status: 308 });
  });

  it("CRM et pages partagées servis, jamais indexés ; robots.txt fermé", () => {
    expect(onCrm("/connexion", "?suivant=%2Fveille")).toEqual({ action: "continue", noindex: true });
    expect(onCrm("/leads/123")).toEqual({ action: "continue", noindex: true });
    expect(onCrm("/desinscription")).toEqual({ action: "continue", noindex: true });
    expect(onCrm("/robots.txt")).toEqual({ action: "robots_closed" });
    // Adresse écrite en majuscules par le navigateur ou le relais : même adresse.
    expect(routeByHost(cfg, { host: "AlBaTrE-CRM.vercel.app", pathname: "/", search: "" })).toMatchObject({ action: "redirect", location: `${CRM}/accueil` });
  });
});

describe("adresse du site (et adresses de déploiement)", () => {
  it("connexion et tableau de bord renvoient vers le CRM, chemin et paramètres conservés", () => {
    expect(onSite("/connexion")).toEqual({ action: "redirect", location: `${CRM}/connexion`, status: 308 });
    expect(onSite("/leads/123", "?depuis=telegram")).toEqual({ action: "redirect", location: `${CRM}/leads/123?depuis=telegram`, status: 308 });
    expect(onSite("/auth/callback", "?code=abc")).toEqual({ action: "redirect", location: `${CRM}/auth/callback?code=abc`, status: 308 });
    expect(routeByHost(cfg, { host: "alb-bsliaku80-nniinn.vercel.app", pathname: "/pipeline", search: "" })).toMatchObject({ action: "redirect", location: `${CRM}/pipeline` });
  });

  it("site, API (webhooks, Inngest) et pages reçues par les clients restent en place", () => {
    for (const p of ["/", "/lavage-de-vitres", "/robots.txt", "/api/inngest", "/api/webhooks/meta", "/completer", "/desinscription", "/confidentialite"]) {
      expect(onSite(p), p).toEqual({ action: "continue", noindex: false });
    }
  });
});
