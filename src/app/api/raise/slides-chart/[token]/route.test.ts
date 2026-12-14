import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The public chart picture route Google fetches while it fills a Slides copy. The deck lives in a
// fake Firestore; the brand's grant and its theme reads are stubbed. Every id is made up.
const store = vi.hoisted(() => ({ db: null as unknown, granted: true }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
vi.mock("@/lib/plans/brandAccess", () => ({ brandCanUse: async () => store.granted }));
vi.mock("@/lib/raise/docs/theme", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/raise/docs/theme")>();
  return { ...real, loadThemeInput: async (ctx: { tenantId: string }) => ({ tenantId: ctx.tenantId, brandName: "Acme", tenant: null }) };
});

const route = await import("./route");
const { createRaiseDoc, saveRaiseVersion } = await import("@/lib/raise/docs/store");
const { sealChartToken, CHART_TOKEN_TTL_MS } = await import("@/lib/raise/docs/slides/chartToken");
const { ACME, block, preSeedSlides, slide } = await import("@/lib/raise/docs/testing/fixtures");

const series = Array.from({ length: 6 }, (_, i) => ({ label: `M${i + 1}`, value: 1000 + i * 400 }));
const chartBlock = block({ id: "mb_chart001", grain: "month", months: 6, name: "Revenue by month", unit: "money", currency: "GBP", value: 3000, display: "£3,000", series });

let db: FakeFirestore;
let docId: string;
let chartSlideId: string;

beforeEach(async () => {
  store.db = db = new FakeFirestore();
  store.granted = true;
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "true");
  vi.stubEnv("CONNECTORS_VAULT_KEY", "chart-route-test-root-0123456789abcdef");
  const chart = slide({ section: "traction", layout: "chart", headline: "Revenue grew every month", blocks: [chartBlock] });
  chartSlideId = chart.id;
  const made = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides: [...preSeedSlides().slice(0, 3), chart], sources: [], outline: "investor_pre_seed", by: "usr_admin", note: "First draft." }, { db });
  if (!made.ok) throw new Error(made.error);
  docId = made.value.id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const get = (token: string) => route.GET(new Request(`https://app.yougrow.test/api/raise/slides-chart/${token}`), { params: Promise.resolve({ token }) });
const tokenFor = (over: Partial<Parameters<typeof sealChartToken>[0]> = {}, now = new Date()) =>
  sealChartToken({ tenantId: "ten_acme", region: "us", docId, version: 1, slideId: chartSlideId, blockId: "mb_chart001", width: 760, height: 328, ...over }, now);

describe("the chart picture route", () => {
  it("answers a PNG of the chart a token names, never cached", async () => {
    const res = await get(tokenFor());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const png = Buffer.from(await res.arrayBuffer());
    expect(png.toString("latin1", 1, 4)).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1520);
  }, 20_000);

  it("answers 404 with the switch off, or the Drive connector or the Raise kit off", async () => {
    for (const off of ["RAISE_SLIDES_EXPORT_ENABLED", "CONNECTOR_GOOGLE_DRIVE_ENABLED", "RAISE_KIT_ENABLED"]) {
      vi.stubEnv(off, "false");
      expect((await get(tokenFor())).status, off).toBe(404);
      vi.stubEnv(off, "true");
    }
  });

  it("answers 404 to an expired, changed or foreign token, another brand, a gone version and a brand without the Raise kit", async () => {
    expect((await get(tokenFor({}, new Date(Date.now() - CHART_TOKEN_TTL_MS - 1000)))).status).toBe(404);
    const t = tokenFor();
    expect((await get(`${t.slice(0, -2)}AA`)).status).toBe(404);
    expect((await get("not-a-token")).status).toBe(404);
    // A token naming another brand finds nothing: the deck is read under the brand the token names.
    expect((await get(tokenFor({ tenantId: "ten_fernhill", region: "eu" }))).status).toBe(404);
    expect((await get(tokenFor({ version: 9 }))).status).toBe(404);
    expect((await get(tokenFor({ blockId: "mb_zzzzzzzz" }))).status).toBe(404);
    expect((await get(tokenFor({ slideId: "sl_zzzzzzzz" }))).status).toBe(404);
    store.granted = false;
    expect((await get(tokenFor())).status).toBe(404);
  });

  it("draws the version the token names, not the deck as it is now", async () => {
    const saved = await saveRaiseVersion(ACME, docId, { baseVersion: 1, slides: preSeedSlides().slice(0, 3), by: "usr_admin" }, { db });
    expect(saved.ok).toBe(true);
    // Version 2 has no chart; version 1 still does.
    expect((await get(tokenFor({ version: 2 }))).status).toBe(404);
    expect((await get(tokenFor({ version: 1 }))).status).toBe(200);
  }, 20_000);
});
