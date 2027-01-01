import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const { showOptions } = await import("./access");

const ADDON = "abcdefghijklmnopabcdefghijklmnop";
const offered = () => showOptions({ tenantId: "ten_A" });
beforeEach(() => {
  const db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_A", { tenantName: "Stillpoint" });
  for (const name of ["PRODUCT_SCREENS_ENABLED", "CAROUSELS_ENABLED"]) vi.stubEnv(name, "true");
  for (const name of ["CHROME_ADDON_ID", "EMAIL_ASSET_BUCKET", "GOOGLE_CLOUD_PROJECT", "KNOWLEDGE_JOB_NAME"]) vi.stubEnv(name, "");
});
afterEach(() => vi.unstubAllEnvs());

it("offers what this copy is set up for, and names the brand", async () => {
  expect(await offered()).toEqual({ brand: "Stillpoint", brandId: "ten_A", addon: null, links: false });
  for (const [name, value] of Object.entries({ CHROME_ADDON_ID: ` ${ADDON} `, EMAIL_ASSET_BUCKET: "example-assets", GOOGLE_CLOUD_PROJECT: "example-project", KNOWLEDGE_JOB_NAME: "knowledge-scraper" })) vi.stubEnv(name, value);
  expect(await offered()).toEqual({ brand: "Stillpoint", brandId: "ten_A", addon: ADDON, links: true });
  for (const wrong of ["https://chromewebstore.google.com/detail/x", ADDON.slice(1), ADDON.replace("a", "z")]) {
    vi.stubEnv("CHROME_ADDON_ID", wrong);
    expect((await offered())?.addon, wrong).toBeNull();
  }
});

it("offers nothing with its switch off, or carousels' off", async () => {
  for (const name of ["PRODUCT_SCREENS_ENABLED", "CAROUSELS_ENABLED"]) {
    vi.stubEnv(name, "TRUE");
    expect(await offered(), name).toBeNull();
    vi.stubEnv(name, "true");
  }
});
