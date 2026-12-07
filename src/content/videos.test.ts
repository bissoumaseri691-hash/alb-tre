import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_VIDEOS, VIDEO_CREDIT } from "./videos";

const PUBLIC_DIR = join(process.cwd(), "public");
/** Poids maximal d'un clip : la page reste légère sur mobile (chargement à l'écran seulement). */
const MAX_VIDEO_BYTES = 4 * 1024 * 1024;
const MAX_POSTER_BYTES = 200 * 1024;

describe("vidéos de l'accueil", () => {
  it("fichiers présents dans public/videos, au bon format et légers", () => {
    for (const video of SITE_VIDEOS) {
      expect(video.src).toMatch(/^\/videos\/[a-z0-9-]+\.mp4$/);
      expect(video.poster).toMatch(/^\/videos\/[a-z0-9-]+\.jpg$/);
      const file = join(PUBLIC_DIR, video.src);
      const poster = join(PUBLIC_DIR, video.poster);
      expect(existsSync(file), video.src).toBe(true);
      expect(existsSync(poster), video.poster).toBe(true);
      expect(statSync(file).size).toBeLessThanOrEqual(MAX_VIDEO_BYTES);
      expect(statSync(poster).size).toBeLessThanOrEqual(MAX_POSTER_BYTES);
    }
  });

  it("textes distincts, descriptifs et sans nom de société", () => {
    expect(new Set(SITE_VIDEOS.map((v) => v.src)).size).toBe(SITE_VIDEOS.length);
    expect(new Set(SITE_VIDEOS.map((v) => v.title)).size).toBe(SITE_VIDEOS.length);
    for (const video of SITE_VIDEOS) {
      expect(video.alt.length).toBeGreaterThan(30);
      expect(video.caption.length).toBeGreaterThan(15);
      for (const text of [video.title, video.caption, video.alt]) expect(text.toLowerCase()).not.toContain("albâtre");
    }
  });

  it("au plus 4 vidéos, et la mention d'illustration est affichée", () => {
    expect(SITE_VIDEOS.length).toBeLessThanOrEqual(4);
    // Clips d'autres laveurs : jamais présentés comme les chantiers de la société.
    expect(VIDEO_CREDIT).toMatch(/illustration/i);
    expect(VIDEO_CREDIT).toMatch(/autoris/i);
  });
});
