import { describe, expect, it } from "vitest";
import {
  contactLinks,
  extractEmails,
  identityProof,
  pickEmail,
  readCompanySite,
  robotsAllows,
  robotsDisallows,
  safeUrl,
  type PageFetch,
} from "./site-reader";

type FakePage = { status?: number; body?: string; location?: string; type?: string };

/** Faux internet : une page par adresse ; enregistre les adresses lues. */
function fakeWeb(pages: Record<string, FakePage>) {
  const visited: string[] = [];
  const fetch: PageFetch = async (url, init) => {
    visited.push(url);
    expect(init.redirect).toBe("manual");
    expect(init.headers["user-agent"]).toMatch(/^crm-veille-b2b/);
    const page = pages[url];
    const headers = new Headers({ "content-type": page?.type ?? "text/html; charset=utf-8", ...(page?.location ? { location: page.location } : {}) });
    return { status: page ? (page.status ?? 200) : 404, headers, text: async () => page?.body ?? "" };
  };
  return { fetch, visited };
}

const WHO = { siren: "912345678", name: "BOULANGERIE DU CENTRE SARL", postcode: "77000", city: "Melun" };

describe("adresses sûres", () => {
  it("refuse IP, localhost, réseaux internes, ports exotiques, identifiants, autres protocoles", () => {
    for (const bad of [
      "http://127.0.0.1/",
      "http://10.0.0.2/admin",
      "http://[::1]/",
      "http://localhost:3000/",
      "https://intranet.corp/",
      "https://exemple.fr:8443/",
      "https://user:pass@exemple.fr/",
      "ftp://exemple.fr/",
      "file:///etc/passwd",
      "https://metadata.google.internal/",
    ]) {
      expect(safeUrl(bad), bad).toBeNull();
    }
    expect(safeUrl("https://www.boulangerie-du-centre.fr/contact#plan")?.toString()).toBe("https://www.boulangerie-du-centre.fr/contact");
  });
});

describe("lecture des pages", () => {
  it("liens contact puis mentions légales, internes seulement", () => {
    const page = new URL("https://www.exemple.fr/");
    const html = `
      <a href="/mentions-legales">Mentions légales</a>
      <a href="https://agence-web.fr/contact">Site réalisé par</a>
      <a href="/nous-contacter">Nous écrire</a>
      <a href="/produits">Produits</a>`;
    expect(contactLinks(html, page).map((u) => u.pathname)).toEqual(["/nous-contacter", "/mentions-legales"]);
  });

  it("emails : mailto, texte, entités, « [at] » ; jamais une image « logo@2x.png »", () => {
    const html = `
      <a href="mailto:Contact@Boulangerie-Du-Centre.fr?subject=Bonjour">écrire</a>
      <p>Commandes : commandes&#64;boulangerie-du-centre.fr</p>
      <p>Gérant : jean [at] boulangerie-du-centre.fr</p>
      <img src="logo@2x.png">`;
    expect(extractEmails(html).sort()).toEqual(
      ["commandes@boulangerie-du-centre.fr", "contact@boulangerie-du-centre.fr", "jean@boulangerie-du-centre.fr"].sort(),
    );
  });

  it("adresse retenue : domaine du site, générique d'abord ; jamais RGPD, sans réponse, ni une autre entreprise", () => {
    const host = "www.boulangerie-du-centre.fr";
    expect(pickEmail(["jean@boulangerie-du-centre.fr", "contact@boulangerie-du-centre.fr"], host)).toBe("contact@boulangerie-du-centre.fr");
    expect(pickEmail(["dpo@boulangerie-du-centre.fr", "noreply@boulangerie-du-centre.fr", "hello@agence-web.fr"], host)).toBeNull();
    // Messagerie grand public publiée par l'artisan sur son site : acceptée, après celles du domaine.
    expect(pickEmail(["boulangerie.centre@orange.fr"], host)).toBe("boulangerie.centre@orange.fr");
    expect(pickEmail(["boulangerie.centre@orange.fr", "jean@boulangerie-du-centre.fr"], host)).toBe("jean@boulangerie-du-centre.fr");
  });

  it("identité : SIREN (espacé ou dans le SIRET), sinon nom ET code postal ; jamais le nom seul", () => {
    expect(identityProof("RCS Melun 912 345 678 00012", WHO)).toBe("siren");
    expect(identityProof("SIRET : 91234567800012", WHO)).toBe("siren");
    expect(identityProof("Boulangerie du Centre, 3 rue Carnot, 77000 Melun", WHO)).toBe("nom");
    expect(identityProof("Boulangerie du Centre, 12 place de la Mairie, 69002 Lyon", WHO)).toBeNull();
    expect(identityProof("La boulangerie du centre-ville vous accueille", { ...WHO, siren: null })).toBeNull();
  });

  it("robots.txt : règles du groupe « * » seulement", () => {
    const rules = robotsDisallows("User-agent: Googlebot\nDisallow: /contact\n\nUser-agent: *\nDisallow: /admin\nDisallow: /prive*\n");
    expect(rules).toEqual(["/admin", "/prive*"]);
    expect(robotsAllows(rules, "/contact")).toBe(true);
    expect(robotsAllows(rules, "/prive/page")).toBe(false);
    expect(robotsAllows(robotsDisallows("User-agent: *\nDisallow: /"), "/")).toBe(false);
  });
});

describe("lecture d'un site d'entreprise", () => {
  const SITE = "https://www.boulangerie-du-centre.fr";

  it("suit la redirection, lit contact et mentions légales, vérifie le SIREN, retient l'adresse publiée", async () => {
    const web = fakeWeb({
      "http://boulangerie-du-centre.fr/": { status: 301, location: `${SITE}/` },
      [`${SITE}/`]: { body: `<h1>Boulangerie du Centre</h1><a href="/contact">Contact</a><a href="/mentions-legales">Mentions légales</a>` },
      [`${SITE}/robots.txt`]: { body: "User-agent: *\nDisallow: /panier", type: "text/plain" },
      [`${SITE}/contact`]: { body: `<a href="mailto:contact@boulangerie-du-centre.fr">Écrivez-nous</a>` },
      [`${SITE}/mentions-legales`]: { body: "Éditeur : Boulangerie du Centre SARL, SIREN 912 345 678, RCS Melun. DPO : dpo@boulangerie-du-centre.fr" },
    });
    const reading = await readCompanySite(web.fetch, "http://boulangerie-du-centre.fr", WHO);
    expect(reading).toEqual({
      status: "trouve",
      site: "boulangerie-du-centre.fr",
      email: "contact@boulangerie-du-centre.fr",
      sourceUrl: `${SITE}/contact`,
      proof: "siren",
    });
    expect(web.visited.length).toBeLessThanOrEqual(6);
  });

  it("homonyme dans une autre ville : rien n'est retenu", async () => {
    const web = fakeWeb({
      [`${SITE}/`]: { body: `<h1>Boulangerie du Centre</h1><p>69002 Lyon</p><a href="mailto:contact@boulangerie-du-centre.fr">x</a>` },
    });
    expect(await readCompanySite(web.fetch, SITE, WHO)).toEqual({ status: "identite_non_verifiee", site: "boulangerie-du-centre.fr" });
  });

  it("annuaire, réseau social ou redirection vers une adresse interne : refusés", async () => {
    const web = fakeWeb({
      "https://www.malin.fr/": { status: 302, location: "http://169.254.169.254/latest/meta-data/" },
    });
    expect((await readCompanySite(web.fetch, "https://www.pagesjaunes.fr/pros/123", WHO)).status).toBe("site_refuse");
    expect((await readCompanySite(web.fetch, "https://www.facebook.com/boulangerie", WHO)).status).toBe("site_refuse");
    expect((await readCompanySite(web.fetch, "https://www.malin.fr", WHO)).status).toBe("site_illisible");
    expect(web.visited).not.toContain("http://169.254.169.254/latest/meta-data/");
  });

  it("site interdit aux robots : rien n'est lu au-delà de l'accueil", async () => {
    const web = fakeWeb({
      [`${SITE}/`]: { body: `<a href="/contact">Contact</a>` },
      [`${SITE}/robots.txt`]: { body: "User-agent: *\nDisallow: /", type: "text/plain" },
    });
    expect((await readCompanySite(web.fetch, SITE, WHO)).status).toBe("robots");
    expect(web.visited).not.toContain(`${SITE}/contact`);
  });
});
