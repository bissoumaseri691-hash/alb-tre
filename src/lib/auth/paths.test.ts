import { describe, expect, it } from "vitest";
import { TAX_CREDIT_PATH } from "@/content/site";
import { VERANDA_PATH } from "@/content/veranda";
import { config as proxyConfig } from "@/proxy";
import { firstParam, isLogoutPath, isPublicPath, loginPath, mfaPath, sanitizeNextPath } from "./paths";

describe("isPublicPath (liste blanche du proxy)", () => {
  const publicPaths = [
    "/prestations/lavage-vitres-particuliers",
    "/lavage-de-vitres",
    "/lavage-de-vitres/fontainebleau",
    "/mentions-legales",
    "/tarifs",
    TAX_CREDIT_PATH,
    VERANDA_PATH,
    "/opengraph-image-12o0cb",
    "/llms.txt",
    "/demande",
    "/demande/merci",
    "/completer/eyJhbGciOi.abc-def_123",
    "/desinscription",
    "/desinscription/confirmee",
    "/confidentialite",
    "/connexion",
    "/deconnexion",
    "/mfa/enroler",
    "/mfa/verifier",
    "/mot-de-passe-oublie",
    "/mot-de-passe/nouveau",
    "/auth/callback",
    "/api/webhooks/meta",
    "/api/inngest",
    "/manifest.webmanifest",
    "/favicon.ico",
    "/robots.txt",
    "/icon.png",
    "/icon1.png",
    "/icon",
    "/apple-icon.png",
    "/apple-touch-icon.png",
    "/apple-touch-icon-180x180.png",
    "/icons/icon-192.png",
    "/_next/static/chunks/main.js",
    "/_next/image",
    "/connexion/",
  ];
  for (const p of publicPaths) {
    it(`public : ${p}`, () => expect(isPublicPath(p)).toBe(true));
  }

  // L'accueil est le site vitrine ; « //pipeline » ou « /./pipeline » restent privés.
  it("public : / (site vitrine), mais pas ses variantes", () => {
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/./pipeline")).toBe(false);
    expect(isPublicPath("/contacts")).toBe(false);
    // Préfixe par segment : un chemin qui commence seulement pareil reste protégé.
    expect(isPublicPath("/prestationsX")).toBe(false);
    expect(isPublicPath("/lavage-de-vitres-admin")).toBe(false);
    expect(isPublicPath("/opengraph-image-12o0cb/autre")).toBe(false);
    expect(isPublicPath("/pipeline/opengraph-image")).toBe(false);
  });

  const privatePaths = [
    "/contacts",
    "/pipeline",
    "/a-valider",
    "/leads/0b6f2c3e-1111-4111-8111-111111111111",
    "/interventions",
    "/indicateurs",
    "/agents",
    "/reglages",
    "/api/leads",
    "/api/inngestx",
    "/api/webhooksx/meta",
    "/api/webhooks-evil",
    "/demandes",
    "/connexion-admin",
    "/mfa-contournement",
    "/authentification",
    "/mot-de-passex",
    "/iconographie",
    "/icons-evil/x",
    "/Connexion",
    "/demande/../pipeline",
    "/demande/%2e%2e/reglages",
    "/mfa/./../reglages",
    "pipeline",
    "",
    "//demande",
  ];
  for (const p of privatePaths) {
    it(`protégé : ${JSON.stringify(p)}`, () => expect(isPublicPath(p)).toBe(false));
  }
});

describe("matcher du proxy", () => {
  // Le matcher Next suit la syntaxe path-to-regexp ; notre motif est une expression régulière
  // entre parenthèses, équivalente à une RegExp ancrée.
  const [source] = proxyConfig.matcher;
  const re = new RegExp(`^${source}$`);

  it("exclut les fichiers statiques, webhooks et Inngest", () => {
    for (const p of [
      "/_next/static/chunks/a.js",
      "/_next/image",
      "/favicon.ico",
      "/manifest.webmanifest",
      "/api/webhooks/meta",
      "/api/inngest",
      "/logo.png",
      "/photos/avant.webp",
      "/fonts/inter.woff2",
      // Vidéos de l'accueil : servies telles quelles, jamais renvoyées vers la connexion du CRM.
      "/videos/vitres-racler.mp4",
      "/videos/vitres-racler.jpg",
    ]) {
      expect(re.test(p), p).toBe(false);
    }
  });

  it("couvre les pages et API applicatives (rafraîchissement de session)", () => {
    // robots.txt aussi : fermé sur l'adresse séparée du CRM (src/lib/auth/hosts.ts).
    for (const p of ["/", "/pipeline", "/leads/1", "/connexion", "/mfa/verifier", "/api/leads", "/reglages", "/robots.txt", "/sitemap.xml"]) {
      expect(re.test(p), p).toBe(true);
    }
  });
});

describe("sanitizeNextPath (redirections ouvertes)", () => {
  it("garde les chemins relatifs du site", () => {
    expect(sanitizeNextPath("/leads/123")).toBe("/leads/123");
    expect(sanitizeNextPath("/pipeline?source=meta_lead_ads&segment=particulier")).toBe(
      "/pipeline?source=meta_lead_ads&segment=particulier",
    );
    expect(sanitizeNextPath("/leads/1#notes")).toBe("/leads/1#notes");
    expect(sanitizeNextPath("/mot-de-passe/nouveau")).toBe("/mot-de-passe/nouveau");
    expect(sanitizeNextPath("/a-valider")).toBe("/a-valider");
  });

  it("normalise les segments « . » et « .. » sans sortir du site", () => {
    expect(sanitizeNextPath("/leads/../reglages")).toBe("/reglages");
    expect(sanitizeNextPath("/../../reglages")).toBe("/reglages");
  });

  const rejected: unknown[] = [
    undefined,
    null,
    42,
    {},
    ["/leads/1"],
    "",
    "pipeline",
    "https://evil.example",
    "http:/evil.example",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "//evil.example",
    "//evil.example/pipeline",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    " /pipeline",
    "/pipeline ",
    "/.//evil.example",
    "/..//evil.example",
    "/a/..//evil.example",
    "/%09/evil.example".replace("%09", "\u0009"),
    "/\u0000/evil.example",
    "/connexion",
    "/connexion?suivant=/pipeline",
    "/deconnexion",
    "/mfa/enroler",
    "/mfa/verifier?suivant=/x",
    "/mot-de-passe-oublie",
    "/auth/callback?code=abc",
    `/${"a".repeat(3000)}`,
  ];
  for (const value of rejected) {
    it(`refuse ${JSON.stringify(value)?.slice(0, 60)}`, () => {
      expect(sanitizeNextPath(value)).toBe("/pipeline");
    });
  }

  it("utilise la valeur de repli fournie", () => {
    expect(sanitizeNextPath("//evil.example", "/mot-de-passe/nouveau")).toBe("/mot-de-passe/nouveau");
    expect(sanitizeNextPath(undefined, "/reglages")).toBe("/reglages");
  });

  it("les barres obliques encodées restent un chemin du site", () => {
    const out = sanitizeNextPath("/%2F%2Fevil.example");
    expect(out.startsWith("//")).toBe(false);
    expect(new URL(out, "https://app.exemple.fr").origin).toBe("https://app.exemple.fr");
  });

  it("aucune entrée aléatoire ne produit une redirection hors du site (fuzz)", () => {
    const alphabet = ["/", "\\", ".", ":", "%", "2", "e", "f", "a", "@", "#", "?", " ", "\t", "\n", "h", "t", "p", "s"];
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 5000; i++) {
      const len = 1 + rand(14);
      let s = "";
      for (let j = 0; j < len; j++) s += alphabet[rand(alphabet.length)];
      const out = sanitizeNextPath(s);
      // Les navigateurs suppriment tabulations et retours à la ligne avant d'interpréter l'URL.
      const asBrowser = out.replace(/[\t\n\r]/g, "");
      expect(asBrowser.startsWith("/"), s).toBe(true);
      expect(asBrowser.startsWith("//"), s).toBe(false);
      expect(new URL(asBrowser, "https://app.exemple.fr").origin, s).toBe("https://app.exemple.fr");
    }
  });
});

describe("loginPath / mfaPath", () => {
  it("ajoute le retour encodé seulement s'il diffère de la page par défaut", () => {
    expect(loginPath()).toBe("/connexion");
    expect(loginPath("/pipeline")).toBe("/connexion");
    expect(loginPath("/leads/1?onglet=notes")).toBe("/connexion?suivant=%2Fleads%2F1%3Fonglet%3Dnotes");
    expect(loginPath("//evil.example")).toBe("/connexion");
  });

  it("choisit vérification ou enrôlement selon le facteur TOTP", () => {
    expect(mfaPath(true)).toBe("/mfa/verifier");
    expect(mfaPath(false)).toBe("/mfa/enroler");
    expect(mfaPath(true, "/reglages")).toBe("/mfa/verifier?suivant=%2Freglages");
    expect(mfaPath(false, "https://evil.example")).toBe("/mfa/enroler");
  });

  it("firstParam garde la première valeur", () => {
    expect(firstParam(["/a", "/b"])).toBe("/a");
    expect(firstParam("/a")).toBe("/a");
    expect(firstParam(undefined)).toBeUndefined();
  });
});

describe("isLogoutPath", () => {
  it("reconnaît /deconnexion, barre finale et segments relatifs résolus", () => {
    for (const p of ["/deconnexion", "/deconnexion/", "/./deconnexion", "/connexion/../deconnexion", "/%2e/deconnexion"]) {
      expect(isLogoutPath(p), p).toBe(true);
    }
  });

  it("tout autre chemin : faux", () => {
    for (const p of [
      "/",
      "/connexion",
      "/deconnexion/autre",
      "/deconnexionx",
      "/Deconnexion",
      "/api/deconnexion",
      "/deconnexion/../pipeline",
      "//deconnexion",
      "deconnexion",
      "",
    ]) {
      expect(isLogoutPath(p), p).toBe(false);
    }
  });
});
