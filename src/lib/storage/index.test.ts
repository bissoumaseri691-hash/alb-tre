import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetEnvForTests } from "@/lib/env";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  upload: vi.fn(),
  createSignedUrls: vi.fn(),
  remove: vi.fn(),
}));

// Client d'administration Supabase simulé : aucun appel réseau.
vi.mock("@/lib/auth", () => ({
  createSupabaseAdminClient: () => ({ storage: { from: mocks.from } }),
}));

const { getSignedPhotoUrls, PhotoValidationError, uploadLeadPhotos } = await import("./index");

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);

beforeEach(() => {
  mocks.from.mockReset().mockReturnValue({ upload: mocks.upload, createSignedUrls: mocks.createSignedUrls, remove: mocks.remove });
  mocks.upload.mockReset().mockImplementation(async (path: string) => ({ data: { path }, error: null }));
  mocks.createSignedUrls.mockReset().mockImplementation(async (paths: string[]) => ({
    data: paths.map((p) => ({ path: p, signedUrl: `https://s.example/${p}?token=t`, error: null })),
    error: null,
  }));
  mocks.remove.mockReset().mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  __resetEnvForTests();
});

describe("uploadLeadPhotos / getSignedPhotoUrls (client d'administration)", () => {
  it("dépose dans le bucket SUPABASE_PHOTOS_BUCKET (défaut « photos »)", async () => {
    const paths = await uploadLeadPhotos([new File([JPEG], "a.jpg", { type: "image/jpeg" })], "site/lead1");
    expect(mocks.from).toHaveBeenCalledWith("photos");
    expect(paths).toHaveLength(1);
    expect(paths[0]).toMatch(/^site\/lead1\/[0-9a-f-]{36}\.jpg$/);
    expect(mocks.upload).toHaveBeenCalledWith(paths[0], expect.any(Uint8Array), {
      contentType: "image/jpeg",
      upsert: false,
      cacheControl: "3600",
    });
  });

  it("utilise le bucket configuré et renvoie des liens signés", async () => {
    vi.stubEnv("SUPABASE_PHOTOS_BUCKET", "photos-staging");
    __resetEnvForTests();
    const urls = await getSignedPhotoUrls(["site/lead1/x.jpg"], 60);
    expect(mocks.from).toHaveBeenCalledWith("photos-staging");
    expect(mocks.createSignedUrls).toHaveBeenCalledWith(["site/lead1/x.jpg"], 60);
    expect(urls).toEqual(["https://s.example/site/lead1/x.jpg?token=t"]);
  });

  it("aucun fichier / aucun chemin : aucun client créé", async () => {
    expect(await uploadLeadPhotos([], "site")).toEqual([]);
    expect(await getSignedPhotoUrls([])).toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("fichier refusé : PhotoValidationError, rien n'est déposé", async () => {
    await expect(
      uploadLeadPhotos([new File([new TextEncoder().encode("<svg onload=x>")], "a.jpg", { type: "image/jpeg" })], "site"),
    ).rejects.toBeInstanceOf(PhotoValidationError);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
