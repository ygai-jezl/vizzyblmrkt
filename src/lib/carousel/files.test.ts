import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 }); // these draw real slides, a second or two each on a busy machine
type Stored = { ok: true; filename: string } | { ok: false; reason: string };
const store = vi.hoisted(() => ({
  storeWorkspaceImage: vi.fn(async (_tenant: string, _workspace: string, _bytes: Buffer, _type: string) => ({ ok: true, filename: "" }) as Stored),
  storeWorkspacePdf: vi.fn(async (_tenant: string, _workspace: string, _bytes: Buffer) => ({ ok: true, filename: "carousel.pdf" }) as Stored),
  deleteWorkspaceAsset: vi.fn(async (_tenant: string, _workspace: string, _filename: string) => {}),
}));
const limit = vi.hoisted(() => ({ png: 8 * 1024 * 1024 }));
vi.mock("@/lib/workspace/assetStore", () => ({
  ...store,
  get MAX_SCREENSHOT_BYTES() {
    return limit.png;
  },
}));
const { openFont } = await import("./draw/fonts");
const { DrawingBusyError, inTurn } = await import("./draw/queue");
const { drawSlide, makeCarouselFiles, PicturesGoneError } = await import("./files");
const { lookFor } = await import("./look");
const { CarouselSchema } = await import("./types");

const font = openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-700.v1.woff")))!;
const colors = { palette: [{ hex: "#101014" }], accent: "#e4572e" };
const brand = {
  name: "Acme Bakery",
  language: "en",
  fonts: { title: font, figure: font, headline: font, name: font, body: font, caption: font },
  looks: { dark: lookFor(colors, "dark"), light: lookFor(colors, "light") },
  logos: { dark: null, light: null },
};
const carousel = CarouselSchema.parse({
  version: 4,
  title: "How we bake",
  slides: [
    { id: "a", kind: "words", headline: "Start early 🥐" },
    { id: "b", kind: "screens", headline: "Then bake", cuts: [{ picture: "gone", area: { x: 0, y: 0, width: 9, height: 9 } }], alt: "The oven" },
  ],
});
/** One whose slides all show what they should. */
const whole = { ...carousel, slides: [carousel.slides[0]!, CarouselSchema.parse({ version: 1, title: "", slides: [{ id: "b", kind: "close", headline: "Come by" }] }).slides[0]!] };
const nothing = async () => null;
const where = { ctx: { tenantId: "ten_A", region: "us" as const, source: "system" as const }, workspaceId: "ws1" };

beforeEach(() => {
  vi.clearAllMocks();
  limit.png = 8 * 1024 * 1024;
  let n = 0;
  store.storeWorkspaceImage.mockImplementation(async (_tenant, _workspace, _bytes, type) => ({ ok: true, filename: `${++n}.${type.split("/")[1]}` }));
});

describe("a carousel's files", () => {
  it("draws a slide at twice its size, and says what it had to leave out", async () => {
    const drawn = await drawSlide(carousel, 0, brand, nothing);
    const { width, height, format } = await sharp(drawn.png).metadata();
    expect([width, height, format, drawn.missing, drawn.gone]).toEqual([2160, 2700, "png", ["🥐"], []]);
    expect((await sharp(drawn.page.jpeg.data).metadata()).chromaSubsampling).toBe("4:4:4");
    expect(drawn.page.lines.map((l) => l.text)).toEqual(["Acme Bakery", "01 / 02", "Start early"]);
    expect((await drawSlide(carousel, 1, brand, nothing)).gone).toEqual(["gone"]);
  });

  it("keeps a PNG of every slide and one PDF of them all, in the brand's workspace", async () => {
    const files = await makeCarouselFiles(where, whole, brand, nothing);
    expect(files).toEqual({ pdf: "carousel.pdf", slides: ["1.png", "2.png"] });
    expect(store.storeWorkspaceImage.mock.calls.map(([tenant, workspace, , type]) => [tenant, workspace, type])).toEqual([["ten_A", "ws1", "image/png"], ["ten_A", "ws1", "image/png"]]);
    const [tenant, workspace, pdf] = store.storeWorkspacePdf.mock.calls[0]!;
    expect([tenant, workspace, pdf.toString("latin1").match(/\/Type \/Page\b/g)!.length]).toEqual(["ten_A", "ws1", 2]);
    expect(store.deleteWorkspaceAsset).not.toHaveBeenCalled();
  });

  const plain = async () => ({ image: new Uint8Array(await sharp({ create: { width: 9, height: 9, channels: 3, background: "#33aa77" } }).png().toBuffer()), width: 9, height: 9, density: 1 });

  it("gives the PDF its title, its language, and what its pictures show", async () => {
    await makeCarouselFiles(where, { ...carousel, slides: carousel.slides.slice(0, 1) }, { ...brand, language: "fr" }, nothing);
    const pdf = store.storeWorkspacePdf.mock.calls[0]![2].toString("latin1");
    const title = Array.from("How we bake", (c) => c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()).join("");
    expect([pdf.includes(`/Title <FEFF${title}>`), pdf.includes("/Lang (fr)")]).toEqual([true, true]);
    expect((await drawSlide(carousel, 1, brand, plain)).page.lines.at(-1)!.text).toBe("The oven");
  });

  it("goes by what Brand says its pictures show when the slide doesn't say", async () => {
    const cut = (picture: string) => ({ picture, area: { x: 0, y: 0, width: 9, height: 9 } });
    const shows: Record<string, string> = { one: "The oven, at dawn.", two: "", three: "Two loaves" };
    const last = async (more: object) => {
      const slides = [{ id: "a", kind: "screens", headline: "Hi", cuts: [cut("one"), cut("two"), cut("three")], ...more }];
      return (await drawSlide(CarouselSchema.parse({ version: 1, title: "Hi", slides }), 0, brand, async (id) => ({ ...(await plain()), shows: shows[id] }))).page.lines.at(-1)!.text;
    };
    expect(await last({})).toBe("The oven, at dawn. Two loaves.");
    expect(await last({ alt: "Our bakery" })).toBe("Our bakery");
    expect(await last({ cuts: [cut("two")] })).toBe("Hi");
  });

  it("shows nothing of what's covered, on any slide with that picture, in the picture and the PDF's page", async () => {
    // Bright green stands for a name. It fills the middle of a grey picture.
    const name = { left: 120, top: 60, width: 160, height: 40 };
    const image = new Uint8Array(
      await sharp({ create: { width: 400, height: 160, channels: 3, background: "#808080" } })
        .composite([{ input: { create: { width: name.width, height: name.height, channels: 3, background: "#00ff00" } }, left: name.left, top: name.top }])
        .png()
        .toBuffer(),
    );
    const open = async () => ({ image, width: 400, height: 160, density: 1 });
    const area = { x: 0, y: 0, width: 400, height: 160 };
    const slides = [
      { id: "a", kind: "cover", headline: "Hi", cut: { picture: "people", area } },
      { id: "b", kind: "screens", headline: "Hi", cuts: [{ picture: "people", area: { ...area, x: 130, width: 200 }, fade: true }] },
      { id: "c", kind: "phone", headline: "Hi", cut: { picture: "people", area: { ...area, x: 100, width: 100 } } },
    ];
    const green = async (file: Buffer | Uint8Array) => {
      const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let n = 0;
      for (let i = 0; i < data.length; i += info.channels) if (data[i + 1]! > data[i]! + 40 && data[i + 1]! > data[i + 2]! + 40) n++;
      return n;
    };
    const covers = [{ picture: "people", x: name.left, y: name.top, width: name.width, height: name.height }];
    for (const index of [0, 1, 2]) {
      const [bare, covered] = await Promise.all([[], covers].map((c) => drawSlide(CarouselSchema.parse({ version: 1, title: "Hi", slides, covers: c }), index, brand, open)));
      expect(await green(bare!.png)).toBeGreaterThan(1000);
      expect([await green(covered!.png), await green(covered!.page.jpeg.data)]).toEqual([0, 0]);
    }
  });

  it("opens a slide's own pictures, each once, and only when its turn comes", async () => {
    const cut = (picture: string) => ({ picture, area: { x: 0, y: 0, width: 9, height: 9 } });
    const slides = [
      { id: "a", kind: "cover", headline: "Hi", cut: cut("one") },
      { id: "b", kind: "screens", headline: "Hi", cuts: [cut("two"), cut("two"), cut("three")] },
    ];
    const open = vi.fn((_id: string) => plain());
    let next = () => {};
    const before = inTurn(() => new Promise<void>((done) => (next = done)));
    const drawn = drawSlide(CarouselSchema.parse({ version: 1, title: "Hi", slides }), 1, brand, open);
    await new Promise((done) => setTimeout(done, 20));
    expect(open).not.toHaveBeenCalled();
    next();
    await before;
    expect((await drawn).gone).toEqual([]);
    expect(open.mock.calls).toEqual([["two"], ["three"]]);
  });

  it("keeps a slide as a JPEG when its PNG is too large to keep", async () => {
    limit.png = 1000;
    const files = await makeCarouselFiles(where, { ...carousel, slides: carousel.slides.slice(0, 1) }, brand, nothing);
    expect(files!.slides).toEqual(["1.jpeg"]);
    const [, , bytes, type] = store.storeWorkspaceImage.mock.calls[0]!;
    expect([type, (await sharp(bytes).metadata()).format]).toEqual(["image/jpeg", "jpeg"]);
  });

  it("keeps a page small enough for twenty of them, even for a photo that is all grain", async () => {
    const [width, height] = [936, 1050];
    const noise = { type: "gaussian", mean: 128, sigma: 60 } as const;
    const image = new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#808080", noise } }).png({ compressionLevel: 1 }).toBuffer());
    const full = CarouselSchema.parse({ version: 1, title: "Hi", slides: [{ id: "a", kind: "screens", headline: "Hi", cuts: [{ picture: "grain", area: { x: 0, y: 0, width, height } }] }] });
    const { png, page } = await drawSlide(full, 0, brand, async () => ({ image, width, height, density: 1 }));
    // At the quality other slides have, it would be more than twice as large.
    expect((await sharp(png).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer()).length).toBeGreaterThan(4_000_000);
    expect(page.jpeg.data.length).toBeLessThan(2_000_000);
  });

  it("keeps nothing when it can't keep everything", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.storeWorkspacePdf.mockResolvedValueOnce({ ok: false, reason: "store_failed" });
    expect(await makeCarouselFiles(where, whole, brand, nothing)).toBeNull();
    expect(store.deleteWorkspaceAsset.mock.calls.map(([, , name]) => name)).toEqual(["1.png", "2.png"]);
  });

  it("keeps nothing that lacks a picture, and says which slide it is", async () => {
    await expect(makeCarouselFiles(where, carousel, brand, nothing)).rejects.toMatchObject({ slides: [2] });
    await expect(makeCarouselFiles(where, carousel, brand, nothing)).rejects.toBeInstanceOf(PicturesGoneError);
    expect([store.deleteWorkspaceAsset.mock.calls.length, store.storeWorkspacePdf.mock.calls.length]).toEqual([2, 0]);
  });

  it("keeps nothing and says it is busy when too many slides are waiting", async () => {
    store.storeWorkspaceImage.mockImplementationOnce(async () => {
      // Others fill the queue while the first slide is being stored.
      for (let i = 0; i < 40; i++) void inTurn(() => new Promise((done) => setTimeout(done, 1)));
      return { ok: true, filename: "1.png" };
    });
    await expect(makeCarouselFiles(where, whole, brand, nothing)).rejects.toBeInstanceOf(DrawingBusyError);
    expect(store.deleteWorkspaceAsset.mock.calls).toEqual([["ten_A", "ws1", "1.png"]]);
  });
});
