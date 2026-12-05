import { describe, expect, it } from "vitest";
import {
  assertSafePrefix,
  createSignedPhotoUrls,
  detectPhotoMime,
  inspectPhotoFiles,
  isSafePhotoPath,
  PHOTO_CONSTRAINTS,
  PhotoValidationError,
  REMOVE_BATCH_SIZE,
  removePhotosFromBucket,
  uploadPhotosToBucket,
  validatePhotoFiles,
  type PhotoBucket,
} from "./photos";

// Débuts de fichiers réels (nombres magiques), complétés d'octets quelconques.
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52];
const WEBP = [...Buffer.from("RIFF"), 0x24, 0x00, 0x00, 0x00, ...Buffer.from("WEBPVP8 ")];
const HEIC = [0x00, 0x00, 0x00, 0x18, ...Buffer.from("ftypheic"), 0x00, 0x00, 0x00, 0x00, ...Buffer.from("mif1heic")];
const HEIF = [0x00, 0x00, 0x00, 0x18, ...Buffer.from("ftypmif1"), 0x00, 0x00, 0x00, 0x00];
const AVIF = [0x00, 0x00, 0x00, 0x1c, ...Buffer.from("ftypavif"), 0x00, 0x00, 0x00, 0x00];
const PDF = [...Buffer.from("%PDF-1.7\n%âãÏÓ")];
const GIF = [...Buffer.from("GIF89a"), 0x01, 0x00];
const HTML = [...Buffer.from("<html><script>")];

function file(header: number[], name: string, type: string, padTo = 64): File {
  const bytes = new Uint8Array(Math.max(padTo, header.length));
  bytes.set(header);
  return new File([bytes], name, { type });
}

describe("detectPhotoMime (nombres magiques)", () => {
  it.each([
    [JPEG, "image/jpeg"],
    [PNG, "image/png"],
    [WEBP, "image/webp"],
    [HEIC, "image/heic"],
    [HEIF, "image/heif"],
  ])("reconnaît %#", (bytes, mime) => {
    expect(detectPhotoMime(new Uint8Array(bytes))).toBe(mime);
  });

  it.each([[PDF], [GIF], [HTML], [AVIF], [[0xff, 0xd8]], [[]]])("refuse les autres contenus %#", (bytes) => {
    expect(detectPhotoMime(new Uint8Array(bytes))).toBeNull();
  });

  it("RIFF sans WEBP (ex. WAV) n'est pas une image", () => {
    expect(detectPhotoMime(new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVE")]))).toBeNull();
  });
});

describe("validatePhotoFiles (contrôle rapide, synchrone)", () => {
  it("accepte jusqu'à 6 photos de types autorisés", () => {
    expect(PHOTO_CONSTRAINTS).toMatchObject({ maxBytes: 8 * 1024 * 1024, maxCount: 6 });
    const files = Array.from({ length: 6 }, (_, i) => file(JPEG, `p${i}.jpg`, "image/jpeg"));
    expect(validatePhotoFiles(files)).toEqual({ ok: true });
    expect(validatePhotoFiles([])).toEqual({ ok: true });
  });

  it("refuse plus de 6 photos", () => {
    const files = Array.from({ length: 7 }, (_, i) => file(JPEG, `p${i}.jpg`, "image/jpeg"));
    expect(validatePhotoFiles(files)).toEqual({ ok: false, error: "6 photos au maximum." });
  });

  it("refuse un fichier de plus de 8 Mo ou vide", () => {
    const big = file(JPEG, "grosse.jpg", "image/jpeg", 8 * 1024 * 1024 + 1);
    expect(validatePhotoFiles([big])).toEqual({ ok: false, error: "Photo n° 1 : 8 Mo au maximum." });
    const empty = new File([], "vide.jpg", { type: "image/jpeg" });
    expect(validatePhotoFiles([empty])).toEqual({ ok: false, error: "Photo n° 1 : le fichier est vide." });
  });

  it("refuse un type annoncé non autorisé, tolère un type inconnu (HEIC sur certains navigateurs)", () => {
    expect(validatePhotoFiles([file(PDF, "devis.pdf", "application/pdf")]).ok).toBe(false);
    expect(validatePhotoFiles([file(GIF, "anim.gif", "image/gif")]).ok).toBe(false);
    expect(validatePhotoFiles([file(HEIC, "IMG_0001.HEIC", "")]).ok).toBe(true);
  });

  it("ne recopie pas le nom de fichier dans le message d'erreur", () => {
    const result = validatePhotoFiles([file(PDF, "<img src=x onerror=alert(1)>.pdf", "application/pdf")]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).not.toContain("onerror");
  });
});

describe("inspectPhotoFiles (contrôle complet des octets)", () => {
  it("détecte le type réel, quel que soit le type annoncé", async () => {
    const result = await inspectPhotoFiles([
      file(PNG, "photo.jpg", "image/jpeg"),
      file(HEIC, "IMG_0001.HEIC", "application/octet-stream"),
      file(WEBP, "salon.webp", "image/webp"),
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.photos.map((p) => [p.mime, p.extension])).toEqual([
        ["image/png", "png"],
        ["image/heic", "heic"],
        ["image/webp", "webp"],
      ]);
      expect(result.photos[0].bytes.length).toBe(64);
    }
  });

  it("refuse un fichier déguisé en image (type MIME menteur)", async () => {
    const result = await inspectPhotoFiles([file(JPEG, "ok.jpg", "image/jpeg"), file(HTML, "piege.jpg", "image/jpeg")]);
    expect(result).toEqual({ ok: false, error: "Photo n° 2 : le contenu n'est pas une image JPEG, PNG, WebP ou HEIC." });
  });

  it("applique d'abord le contrôle rapide", async () => {
    const files = Array.from({ length: 7 }, (_, i) => file(JPEG, `p${i}.jpg`, "image/jpeg"));
    expect(await inspectPhotoFiles(files)).toEqual({ ok: false, error: "6 photos au maximum." });
  });
});

type UploadCall = { path: string; size: number; contentType: string; upsert: boolean };

function fakeBucket(opts: { failOn?: (path: string) => boolean } = {}) {
  const uploads: UploadCall[] = [];
  const removed: string[][] = [];
  const signCalls: Array<{ paths: string[]; expiresIn: number }> = [];
  const stored = new Set<string>();
  const bucket: PhotoBucket = {
    async upload(path, body, options) {
      uploads.push({ path, size: body.length, contentType: options.contentType, upsert: options.upsert });
      if (opts.failOn?.(path)) return { data: null, error: { message: "Quota dépassé" } };
      stored.add(path);
      return { data: { path }, error: null };
    },
    async createSignedUrls(paths, expiresIn) {
      signCalls.push({ paths, expiresIn });
      return {
        data: paths.map((p) =>
          stored.has(p)
            ? { path: p, signedUrl: `https://projet.supabase.co/storage/v1/object/sign/photos/${p}?token=t`, error: null }
            : { path: p, signedUrl: null, error: "Object not found" },
        ),
        error: null,
      };
    },
    async remove(paths) {
      removed.push(paths);
      for (const p of paths) stored.delete(p);
      return { error: null };
    },
  };
  return { bucket, uploads, removed, signCalls, stored };
}

function sequentialIds(): () => string {
  let i = 0;
  return () => `00000000-0000-4000-8000-${String(++i).padStart(12, "0")}`;
}

describe("uploadPhotosToBucket", () => {
  it("dépose sous <préfixe>/<uuid>.<ext> avec le type détecté, jamais le nom d'origine", async () => {
    const { bucket, uploads } = fakeBucket();
    const paths = await uploadPhotosToBucket(
      bucket,
      [file(JPEG, "../../etc/passwd.jpg", "image/jpeg"), file(PNG, "cuisine sale.png", "image/png")],
      "site/2026-11/abc123",
      { randomUUID: sequentialIds() },
    );
    expect(paths).toEqual([
      "site/2026-11/abc123/00000000-0000-4000-8000-000000000001.jpg",
      "site/2026-11/abc123/00000000-0000-4000-8000-000000000002.png",
    ]);
    expect(uploads).toEqual([
      { path: paths[0], size: 64, contentType: "image/jpeg", upsert: false },
      { path: paths[1], size: 64, contentType: "image/png", upsert: false },
    ]);
    expect(JSON.stringify(uploads)).not.toContain("passwd");
  });

  it("noms aléatoires par défaut (crypto.randomUUID)", async () => {
    const { bucket } = fakeBucket();
    const [a, b] = await uploadPhotosToBucket(bucket, [file(JPEG, "a.jpg", "image/jpeg"), file(JPEG, "a.jpg", "image/jpeg")], "site");
    expect(a).toMatch(/^site\/[0-9a-f-]{36}\.jpg$/);
    expect(a).not.toBe(b);
  });

  it("refuse les fichiers invalides sans rien déposer", async () => {
    const { bucket, uploads } = fakeBucket();
    await expect(uploadPhotosToBucket(bucket, [file(HTML, "x.jpg", "image/jpeg")], "site")).rejects.toBeInstanceOf(
      PhotoValidationError,
    );
    expect(uploads).toHaveLength(0);
  });

  it("refuse un préfixe dangereux", async () => {
    const { bucket } = fakeBucket();
    for (const prefix of ["", "../autre", "/racine", "site/../x", "site//x", "site/x/", "a b", "site\\x"]) {
      await expect(uploadPhotosToBucket(bucket, [file(JPEG, "a.jpg", "image/jpeg")], prefix)).rejects.toThrow(/Préfixe/);
    }
    expect(assertSafePrefix("complement/lead_42")).toBe("complement/lead_42");
  });

  it("tout ou rien : un échec supprime les photos déjà déposées", async () => {
    const { bucket, removed, stored } = fakeBucket({ failOn: (p) => p.endsWith("2.png") });
    await expect(
      uploadPhotosToBucket(bucket, [file(JPEG, "a.jpg", "image/jpeg"), file(PNG, "b.png", "image/png")], "site", {
        randomUUID: sequentialIds(),
      }),
    ).rejects.toThrow(/Quota dépassé/);
    expect(removed).toEqual([["site/00000000-0000-4000-8000-000000000001.jpg"]]);
    expect(stored.size).toBe(0);
  });

  it("aucun fichier : aucun appel", async () => {
    const { bucket, uploads } = fakeBucket();
    expect(await uploadPhotosToBucket(bucket, [], "site")).toEqual([]);
    expect(uploads).toHaveLength(0);
  });
});

describe("createSignedPhotoUrls", () => {
  it("liens signés dans l'ordre demandé, durée par défaut 15 min, chemins inconnus omis", async () => {
    const { bucket, signCalls } = fakeBucket();
    const paths = await uploadPhotosToBucket(bucket, [file(JPEG, "a.jpg", "image/jpeg"), file(PNG, "b.png", "image/png")], "site", {
      randomUUID: sequentialIds(),
    });
    const urls = await createSignedPhotoUrls(bucket, [paths[1], "site/inconnue.jpg", paths[0]]);
    expect(urls).toEqual([
      `https://projet.supabase.co/storage/v1/object/sign/photos/${paths[1]}?token=t`,
      `https://projet.supabase.co/storage/v1/object/sign/photos/${paths[0]}?token=t`,
    ]);
    expect(signCalls[0].expiresIn).toBe(900);
  });

  it("ignore les chemins dangereux et valide la durée", async () => {
    const { bucket, signCalls } = fakeBucket();
    expect(await createSignedPhotoUrls(bucket, ["../secret.jpg", "/abs.jpg"])).toEqual([]);
    expect(signCalls).toHaveLength(0);
    await expect(createSignedPhotoUrls(bucket, ["site/a.jpg"], 0)).rejects.toThrow(/Durée/);
    await expect(createSignedPhotoUrls(bucket, ["site/a.jpg"], 30 * 24 * 3600)).rejects.toThrow(/Durée/);
    expect(isSafePhotoPath("site/2026-11/abc.jpg")).toBe(true);
    expect(isSafePhotoPath("site/../abc.jpg")).toBe(false);
  });

  it("erreur du stockage => exception", async () => {
    const bucket: PhotoBucket = {
      upload: async () => ({ data: null, error: { message: "x" } }),
      createSignedUrls: async () => ({ data: null, error: { message: "Bucket not found" } }),
      remove: async () => ({ error: null }),
    };
    await expect(createSignedPhotoUrls(bucket, ["site/a.jpg"])).rejects.toThrow(/Bucket not found/);
  });
});

describe("removePhotosFromBucket (effacement RGPD)", () => {
  it("supprime par lots, sans doublon, en ignorant les chemins dangereux", async () => {
    const { bucket, removed } = fakeBucket();
    const many = Array.from({ length: REMOVE_BATCH_SIZE + 5 }, (_, i) => `site/lead/${i}.jpg`);
    const count = await removePhotosFromBucket(bucket, [...many, many[0], "../autre.jpg", "/abs.jpg"]);
    expect(count).toBe(REMOVE_BATCH_SIZE + 5);
    expect(removed.map((batch) => batch.length)).toEqual([REMOVE_BATCH_SIZE, 5]);
    expect(removed.flat()).not.toContain("../autre.jpg");
  });

  it("rien à supprimer : aucun appel", async () => {
    const { bucket, removed } = fakeBucket();
    expect(await removePhotosFromBucket(bucket, [])).toBe(0);
    expect(removed).toEqual([]);
  });

  it("refus du stockage => exception", async () => {
    const bucket: PhotoBucket = {
      upload: async () => ({ data: null, error: null }),
      createSignedUrls: async () => ({ data: [], error: null }),
      remove: async () => ({ error: { message: "Bucket not found" } }),
    };
    await expect(removePhotosFromBucket(bucket, ["site/a.jpg"])).rejects.toThrow(/Bucket not found/);
  });
});
