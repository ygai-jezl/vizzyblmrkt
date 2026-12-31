import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Draws one slide on the server and says how it went. Switch, sign-in, then an admin who runs this copy.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const google = vi.hoisted(() => ({ googleFontTtf: vi.fn() }));
vi.mock("@/lib/content/imageStyle/render/googleFonts", () => google);

const { GET } = await import("./route");
const { measured } = await import("./measured");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "ada@example.com", emailVerified: true };
const get = (query = "", headers: Record<string, string> = {}) => GET(new Request(`http://localhost/api/admin/carousel/draw-check${query}`, { headers }));
const bundled: Record<string, string> = { Unbounded: "montserrat", Geist: "inter", Fraunces: "playfair-display", "Work Sans": "nunito" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CAROUSELS_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "ada@example.com");
  session.getAdminContext.mockResolvedValue(admin);
  google.googleFontTtf.mockImplementation(async (family: string, weight: number) =>
    readFileSync(join(process.cwd(), "public/email-fonts", `${bundled[family]}-${weight}.v1.woff`)),
  );
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/admin/carousel/draw-check", () => {
  it("does nothing with the switch off", async () => {
    for (const value of ["", "false", "TRUE", "1"]) {
      vi.stubEnv("CAROUSELS_ENABLED", value);
      const res = await get();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "carousels_disabled" });
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(google.googleFontTtf).not.toHaveBeenCalled();
  });

  it("does nothing when nobody is signed in, for anyone but an admin who runs this copy, or from another site", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    for (const other of [{ role: "member" }, { email: "ben@example.com" }, { emailVerified: false }]) {
      session.getAdminContext.mockResolvedValue({ ...admin, ...other });
      expect((await get()).status).toBe(403);
    }
    session.getAdminContext.mockResolvedValue(admin);
    expect((await get("", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await get("?brand=3")).status).toBe(400);
    expect(google.googleFontTtf).not.toHaveBeenCalled();
  });

  it("draws the slide in the look of the brand it's asked for, one at a time", async () => {
    const [first, second] = await Promise.all([get("?brand=2"), get()]);
    expect([first.status, second.status]).toEqual([200, 429]);
    expect(first.headers.get("content-type")).toBe("image/png");
    expect(first.headers.get("cache-control")).toBe("no-store");
    const { data, info } = await sharp(Buffer.from(await first.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 2160, height: 2700, channels: 3 });
    expect([...data.subarray(0, 3)]).toEqual([0xf6, 0xef, 0xe2]); // the bakery's cream
    expect(google.googleFontTtf.mock.calls).toEqual([["Fraunces", 700], ["Work Sans", 400]]);
  }, 30_000);

  it("says how long it took and what it used", async () => {
    const res = await get("?facts=1");
    const facts = await res.json();
    expect(facts).toEqual({
      brand: "Acme Studio",
      ms: expect.any(Number),
      longestHoldMs: expect.any(Number),
      memoryMb: { before: expect.any(Number), peak: expect.any(Number), after: expect.any(Number) },
      picture: { kb: expect.any(Number), screenKb: expect.any(Number) },
      server: expect.objectContaining({ sharp: sharp.versions.sharp, cores: expect.any(Number) }),
    });
    expect(facts.ms).toBeGreaterThan(20); // the drawing, not the moment before it
    expect(google.googleFontTtf.mock.calls).toEqual([["Unbounded", 700], ["Geist", 400]]);
  }, 30_000);

  it("says so when a font can't be had or won't open, and can be asked again", async () => {
    google.googleFontTtf.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(502);
    google.googleFontTtf.mockResolvedValueOnce(Buffer.from("not a font"));
    expect(await (await get()).json()).toEqual({ error: "font_unavailable" });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    google.googleFontTtf.mockRejectedValueOnce(new Error("no network"));
    const failed = await get();
    expect([failed.status, await failed.json()]).toEqual([500, { error: "draw_failed", detail: "no network" }]);
    quiet.mockRestore();
    google.googleFontTtf.mockResolvedValueOnce(null);
    expect((await get()).status).toBe(502); // not still busy with the ones that failed
  });
});

describe("what the check says of the time it took", () => {
  it.each(["start", "end"])("counts a hold at the very %s", async (at) => {
    const hold = () => {
      for (const until = performance.now() + 150; performance.now() < until; );
    };
    const { facts } = await measured(async () => {
      if (at === "start") hold();
      await new Promise((done) => setTimeout(done, 30));
      if (at === "end") hold();
    });
    expect(facts.longestHoldMs).toBeGreaterThan(120);
    expect(facts.ms).toBeGreaterThanOrEqual(175);
  });
});
