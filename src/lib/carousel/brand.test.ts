import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandFont } from "@/lib/types/brandFont";
import type { Tenant } from "@/lib/types/tenant";
import { fontFile, outline } from "./draw/testing/fontFile";

const rows = vi.hoisted(() => ({ listBrandFonts: vi.fn(async () => [] as BrandFont[]), updateBrandFont: vi.fn() }));
vi.mock("@/lib/admin/brandFonts", () => rows);
const store = vi.hoisted(() => ({ readBrandFont: vi.fn(), storeDerivedBrandFont: vi.fn(), readCachedFont: vi.fn(), storeCachedFont: vi.fn() }));
vi.mock("@/lib/tenant/brandFontStore", () => store);
const google = vi.hoisted(() => ({ googleFontTtf: vi.fn(async (_family: string, _weight: number) => null as Buffer | null) }));
vi.mock("@/lib/content/imageStyle/render/googleFonts", () => google);
vi.mock("@/lib/tenant/control", () => ({ setTenantSiteFonts: vi.fn() }));
const logos = vi.hoisted(() => ({ getPrimaryLogo: vi.fn(async () => null as { filename: string } | null) }));
vi.mock("@/lib/admin/brandLogos", () => logos);
const files = vi.hoisted(() => ({ readBrandLogo: vi.fn() }));
vi.mock("@/lib/tenant/brandLogo", () => files);
const { loadSlideBrand, slideAccent } = await import("./brand");
const { madeUpNote } = await import("./layout");
const { DrawingBusyError, inTurn } = await import("./draw/queue");

const ctx = { tenantId: "ten_A", region: "us" as const, source: "system" as const };
const tenant = (more: object = {}) => ({ id: "ten_A", tenantName: "Bake", ...more }) as Tenant;
const styles = (named: Record<string, string>) => ({ brandTypography: { styles: Object.entries(named).map(([role, fontFamily]) => ({ id: role, name: role, role, fontFamily })) } });
const bundledFont = (name: string) => readFileSync(join(process.cwd(), "public/email-fonts", `${name}.v1.woff`));
const upload = (more: Partial<BrandFont>): BrandFont => ({ id: "f", tenantId: "ten_A", family: "Lora", filename: "a.woff", mimeType: "font/woff", title: "Lora", byteSize: 1, weight: 700, italic: false, inspectedAt: "t", createdAt: "t", ...more });
/** A shape with so many corners. */
const shape = (corners: number) => outline(Array.from({ length: corners }, (_, i) => [i < corners / 2 ? 0 : 1000, i, true]));
/** What says that a slide's data is made up, and its capitals but for the Turkish İ. */
const note = (language: string) => madeUpNote(language) + madeUpNote(language).toUpperCase();
/** What the layout can write by itself in English. */
const OWN = `SWIPE →0123456789/.,*${note("en")}`;
/** A font whose every letter is so many thousandths of the size wide. */
const wide = (advance: number, characters: string, corners = 4) => fontFile("TrueType", [...new Set(characters)].map((character) => ({ character, advance, outline: shape(corners) })));

beforeEach(() => {
  vi.clearAllMocks();
  google.googleFontTtf.mockResolvedValue(null);
  vi.stubEnv("BRAND_IMAGE_STYLE_SITE_FONTS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the fonts slides are set in", () => {
  it("are the families Brand names, each as heavy as its words need", async () => {
    google.googleFontTtf.mockImplementation(async (family, weight) => bundledFont(family === "Unbounded" ? "poppins-700" : weight === 400 ? "nunito-400" : "inter-700"));
    await loadSlideBrand(ctx, tenant(styles({ title: "Unbounded", body: "Geist", caption: "Geist Mono" })), ["Bake it"]);
    const asked = google.googleFontTtf.mock.calls.filter(([family]) => family !== "Inter").map((call) => call.join(" "));
    expect(asked.sort()).toEqual(["Geist 400", "Geist Mono 400", "Unbounded 600", "Unbounded 700", "Unbounded 800", "Unbounded 900"]);
  });

  it("are the brand's own files first, the nearest in weight", async () => {
    rows.listBrandFonts.mockResolvedValue([upload({ id: "1", filename: "regular.woff", weight: 400 }), upload({ id: "2", filename: "bold.woff", weight: 700 })]);
    store.readBrandFont.mockImplementation(async (_tenant: string, filename: string) => ({ bytes: bundledFont(filename === "bold.woff" ? "lora-700" : "lora-400") }));
    const { fonts } = await loadSlideBrand(ctx, tenant(), ["Bake it"]);
    expect(fonts.title.width("Bake", 100)).toBeCloseTo(fonts.headline.width("Bake", 100));
    expect(fonts.title.width("Bake", 100)).not.toBeCloseTo(fonts.body.width("Bake", 100));
    rows.listBrandFonts.mockResolvedValue([]);
  });

  it("are read once and opened once when one file does for all of them", async () => {
    rows.listBrandFonts.mockResolvedValueOnce([upload({})]);
    store.readBrandFont.mockResolvedValue({ bytes: wide(600, `${OWN}BAKTbakeit`) });
    const { fonts } = await loadSlideBrand(ctx, tenant(), ["Bake it"]);
    expect(store.readBrandFont.mock.calls).toEqual([["ten_A", "a.woff"]]);
    expect([...new Set(Object.values(fonts))].map((font) => font.width("Bake", 100))).toEqual([240]);
  });

  it("keep a very ornate one for headlines, and set small words in the next", async () => {
    google.googleFontTtf.mockImplementation(async (family) => (family === "Chalk" ? wide(600, `${OWN}BAKEbake`, 700) : null));
    const chalk = tenant(styles({ title: "Chalk", body: "Chalk" }));
    const { fonts, trouble } = await loadSlideBrand(ctx, chalk, ["Bake"]);
    const { trouble: none, fonts: { body: plain } } = await loadSlideBrand(ctx, null, ["Bake"]);
    expect([trouble, none]).toEqual([["small_words"], []]);
    expect([fonts.headline.width("Bake", 100), fonts.body.width("Bake", 100)]).toEqual([240, plain.width("Bake", 100)]);
    // One with four hundred corners a letter does for both.
    google.googleFontTtf.mockImplementation(async (family) => (family === "Chalk" ? wide(600, `${OWN}BAKEbake`, 400) : null));
    const both = await loadSlideBrand(ctx, chalk, ["Bake"]);
    expect([both.fonts.body.width("Bake", 100), both.trouble]).toEqual([240, []]);
  });

  it("are the ones YouGrow ships when the brand has none, or its file can't be drawn with", async () => {
    const plain = await loadSlideBrand(ctx, null, ["Bake it"]);
    expect(plain.name).toBe("Your brand");
    rows.listBrandFonts.mockResolvedValueOnce([upload({})]);
    store.readBrandFont.mockResolvedValue({ bytes: Buffer.from("not a font") });
    const broken = await loadSlideBrand(ctx, tenant(), ["Bake it"]);
    for (const role of ["title", "body"] as const) expect(broken.fonts[role].width("Bake", 100)).toBe(plain.fonts[role].width("Bake", 100));
    // With a family named as well, that one comes first.
    rows.listBrandFonts.mockResolvedValueOnce([upload({})]);
    google.googleFontTtf.mockResolvedValue(wide(600, "Bake"));
    const next = await loadSlideBrand(ctx, tenant(styles({ body: "Geist" })), ["Bake"]);
    expect(next.fonts.body.width("Bake", 100)).toBe(240);
  });

  it("fetches spare letters only when the words need some, and uses them for those alone", async () => {
    // The brand's font has everything the layout writes by itself, so only the words can need more.
    const own = wide(600, `${OWN}BAKTbakeitł`);
    const inter = wide(900, "ŁłódźÓDŹ");
    google.googleFontTtf.mockImplementation(async (family) => (family === "Inter" ? inter : own));
    const acme = tenant(styles({ title: "Unbounded", body: "Unbounded" }));
    await loadSlideBrand(ctx, acme, ["Bake it"]);
    expect(google.googleFontTtf.mock.calls.some(([family]) => family === "Inter")).toBe(false);
    // A small label is set in capitals, and it has no Ł.
    await loadSlideBrand(ctx, acme, ["ł"]);
    expect(google.googleFontTtf.mock.calls.some(([family]) => family === "Inter")).toBe(true);
    google.googleFontTtf.mockClear();
    const { fonts } = await loadSlideBrand(ctx, acme, ["Bake it", "Łódź"]);
    expect(google.googleFontTtf.mock.calls.filter(([family]) => family === "Inter").map(([, weight]) => weight).sort()).toEqual([400, 400, 700, 700, 700, 700]);
    expect([fonts.body.width("Bake", 100), fonts.body.width("Łódź", 100)]).toEqual([240, 330]); // the d is its own
    expect(fonts.headline.missing("Bake Łódź 日")).toEqual(["日"]);
    // The brand's own name is on every slide.
    google.googleFontTtf.mockClear();
    expect((await loadSlideBrand(ctx, { ...acme, tenantName: "Łódź" }, ["Bake it"])).fonts.name.missing("Łódź")).toEqual([]);
  });

  it("fetches one for each mark the layout writes by itself, too", async () => {
    for (const mark of "→0/.,*") {
      google.googleFontTtf.mockClear();
      google.googleFontTtf.mockImplementation(async (family) => (family === "Inter" ? null : wide(600, `${OWN}BAKTbakeit`.replace(mark, ""))));
      await loadSlideBrand(ctx, tenant(styles({ title: "Unbounded", body: "Unbounded" })), ["Bake it"]);
      expect(google.googleFontTtf.mock.calls.some(([family]) => family === "Inter"), mark).toBe(true);
    }
  });

  it("have the capitals of the brand's own language, and what the layout says in it", async () => {
    vi.stubEnv("CONTENT_LANGUAGE_ENABLED", "true");
    const lacked = async (defaultLocale: string, own: string) => {
      google.googleFontTtf.mockClear();
      google.googleFontTtf.mockImplementation(async (family) => (family === "Inter" ? null : wide(600, own)));
      const { language } = await loadSlideBrand(ctx, tenant({ ...styles({ title: "Unbounded", body: "Unbounded" }), defaultLocale }), ["Bake it"]);
      return [language, google.googleFontTtf.mock.calls.some(([family]) => family === "Inter")];
    };
    const english = `${OWN}BAKTbakeit`;
    expect(await lacked("en-GB", english)).toEqual(["en", false]);
    expect(await lacked("tr", `${english}YDR${note("tr")}`)).toEqual(["tr", true]); // a Turkish i is İ in capitals
    expect(await lacked("tr", `${english}YDR${note("tr")}İ`)).toEqual(["tr", false]);
    expect(await lacked("de", `${english}${note("de")}`)).toEqual(["de", true]); // WISCHEN
    expect(await lacked("de", `${english}CHN`)).toEqual(["de", true]); // Erfundene Daten
    expect(await lacked("de", `${english}CHN${note("de")}`)).toEqual(["de", false]);
  });
});

describe("the colours and the logo slides use", () => {
  const palette = [{ hex: "#101014" }, { hex: "#ffffff" }, { hex: "#e4572e" }];

  it("pick the first colour with some colour in it, unless the brand has chosen", () => {
    expect(slideAccent(tenant({ brandKit: { palette } }))).toBe("#e4572e");
    expect(slideAccent(tenant({ brandKit: { palette }, imageStyle: { accentHex: "#101014" } }))).toBe("#101014");
    // A dark green has some, and a strong orange after it has more.
    expect(slideAccent(tenant({ brandKit: { palette: [{ hex: "#1f3b2d" }, ...palette] } }))).toBe("#e4572e");
    expect(slideAccent(tenant({ brandKit: { palette: [...palette.slice(0, 2), { hex: "#1f3b2d" }] } }))).toBe("#1f3b2d");
    expect(slideAccent(tenant({ brandKit: { palette: palette.slice(0, 2) } }))).toBe("#101014");
  });

  it("make the logo ready for each ground", async () => {
    const black = await sharp({ create: { width: 200, height: 80, channels: 4, background: "#000000" } }).extend({ top: 9, bottom: 9, left: 9, right: 9, background: "#00000000" }).png().toBuffer();
    logos.getPrimaryLogo.mockResolvedValue({ filename: "black.png" });
    files.readBrandLogo.mockResolvedValue({ bytes: black, contentType: "image/png" });
    const brand = await loadSlideBrand(ctx, tenant({ brandKit: { palette } }), ["Hi"]);
    expect(files.readBrandLogo).toHaveBeenCalledWith("ten_A", "black.png");
    expect(brand.trouble).toEqual([]);
    const middle = async (image: Uint8Array) => [...(await sharp(image).extract({ left: 50, top: 40, width: 1, height: 1 }).raw().toBuffer())];
    expect(await middle(brand.logos.dark!.image)).toEqual([255, 255, 255, 255]);
    expect(await middle(brand.logos.light!.image)).toEqual([0, 0, 0, 255]);

    // The next slide has it without reading it again. Another brand's file of the same name is another logo.
    await loadSlideBrand(ctx, tenant(), ["Hi"]);
    expect(files.readBrandLogo).toHaveBeenCalledTimes(1);
    await loadSlideBrand({ ...ctx, tenantId: "ten_B" }, tenant(), ["Hi"]);
    expect(files.readBrandLogo).toHaveBeenLastCalledWith("ten_B", "black.png");
  });

  it("do without the logo when Brand keeps it off social pictures, or it can't be read", async () => {
    logos.getPrimaryLogo.mockResolvedValue({ filename: "unread.png" });
    files.readBrandLogo.mockResolvedValue(null);
    for (let i = 0; i < 2; i++) expect(await loadSlideBrand(ctx, tenant(), ["Hi"])).toMatchObject({ logos: { dark: null, light: null }, trouble: ["logo"] });
    // It may be back the next time.
    expect(files.readBrandLogo).toHaveBeenCalledTimes(2);
    logos.getPrimaryLogo.mockRejectedValueOnce(new Error("offline"));
    expect((await loadSlideBrand(ctx, tenant(), ["Hi"])).logos).toEqual({ dark: null, light: null });
    files.readBrandLogo.mockClear();
    expect((await loadSlideBrand(ctx, tenant({ imageStyle: { logoOnSocial: false } }), ["Hi"])).trouble).toEqual([]);
    expect(files.readBrandLogo).not.toHaveBeenCalled();
  });

  it("say they are busy when too many are waiting, and never leave the logo out for it", async () => {
    logos.getPrimaryLogo.mockResolvedValue({ filename: "broken.png" });
    files.readBrandLogo.mockResolvedValue({ bytes: Buffer.from("not a picture"), contentType: "image/png" });
    const turns = Array.from({ length: 40 }, () => inTurn(() => new Promise((done) => setTimeout(done, 1))));
    await expect(loadSlideBrand(ctx, tenant(), ["Hi"])).rejects.toBeInstanceOf(DrawingBusyError);
    await Promise.all(turns);
    expect((await loadSlideBrand(ctx, tenant(), ["Hi"])).logos.dark).toBeNull();
  });
});
