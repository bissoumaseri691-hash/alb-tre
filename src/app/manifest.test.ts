import { describe, expect, it } from "vitest";
import manifest from "./manifest";
import Icon, { generateImageMetadata } from "./icon";
import AppleIcon, { size as appleSize } from "./apple-icon";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function pngSize(bytes: Uint8Array): { width: number; height: number } {
  // En-tête IHDR : largeur et hauteur sur 4 octets big-endian à partir de l'octet 16.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe("manifeste PWA", () => {
  const m = manifest();

  it("est installable : nom neutre, standalone, démarre sur le pipeline", () => {
    expect(m.name).toBe("Albatre — Gestion des demandes");
    expect(m.short_name).toBe("Albatre");
    expect(m.lang).toBe("fr");
    expect(m.start_url).toBe("/pipeline");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("ne contient pas de valeur propre à l'entreprise", () => {
    const json = JSON.stringify(m);
    expect(json).not.toContain("[NOM_SOCIETE]");
    expect(json).not.toMatch(/melun/i);
  });

  it("déclare des icônes 192 et 512 (dont une maskable) servies par icon.tsx", () => {
    const icons = m.icons ?? [];
    expect(icons).toContainEqual({ src: "/icon/192", sizes: "192x192", type: "image/png", purpose: "any" });
    expect(icons).toContainEqual({ src: "/icon/512", sizes: "512x512", type: "image/png", purpose: "any" });
    expect(icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);

    const generatedIds = generateImageMetadata().map((meta) => `/icon/${meta.id}`);
    for (const icon of icons) expect(generatedIds).toContain(icon.src);
  });

  it("les raccourcis pointent vers des pages du tableau de bord", () => {
    expect((m.shortcuts ?? []).map((s) => s.url)).toEqual(["/a-valider", "/pipeline", "/interventions"]);
  });
});

describe("icônes générées", () => {
  it("generateImageMetadata décrit 32, 192 et 512 px", () => {
    expect(generateImageMetadata()).toEqual([
      { id: "32", contentType: "image/png", size: { width: 32, height: 32 } },
      { id: "192", contentType: "image/png", size: { width: 192, height: 192 } },
      { id: "512", contentType: "image/png", size: { width: 512, height: 512 } },
    ]);
  });

  it("produit un PNG à la bonne taille", async () => {
    const res = await Icon({ id: Promise.resolve("192") });
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(bytes.slice(0, 8))).toEqual(PNG_SIGNATURE);
    expect(pngSize(bytes)).toEqual({ width: 192, height: 192 });
  });

  it("un identifiant inconnu retombe sur 32 px", async () => {
    const res = await Icon({ id: Promise.resolve("999") });
    expect(pngSize(new Uint8Array(await res.arrayBuffer()))).toEqual({ width: 32, height: 32 });
  });

  it("l'icône Apple fait 180 px", async () => {
    const res = AppleIcon();
    expect(pngSize(new Uint8Array(await res.arrayBuffer()))).toEqual(appleSize);
  });
});
