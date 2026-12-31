import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Stored = { ok: true; filename: string } | { ok: false; reason: string };
const store = vi.hoisted(() => ({
  storeWorkspaceImage: vi.fn(async (_tenant: string, _workspace: string, _bytes: Buffer, _type: string) => ({ ok: true, filename: "" }) as Stored),
  storeWorkspacePdf: vi.fn(async (_tenant: string, _workspace: string, _bytes: Buffer) => ({ ok: true, filename: "carousel.pdf" }) as Stored),
  deleteWorkspaceAsset: vi.fn(async (_tenant: string, _workspace: string, _filename: string) => {}),
}));
vi.mock("@/lib/workspace/assetStore", () => store);
const { openFont } = await import("./draw/fonts");
const { DrawingBusyError, inTurn } = await import("./draw/queue");
const { deleteCarouselFiles, drawSlide, makeCarouselFiles } = await import("./files");
const { lookFor } = await import("./look");
const { CarouselSchema } = await import("./types");

const font = openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-700.v1.woff")))!;
const colors = { palette: [{ hex: "#101014" }], accent: "#e4572e" };
const brand = {
  name: "Acme Bakery",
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
const where = { ctx: { tenantId: "ten_A", region: "us" as const, source: "system" as const }, workspaceId: "ws1" };

beforeEach(() => {
  vi.clearAllMocks();
  let n = 0;
  store.storeWorkspaceImage.mockImplementation(async () => ({ ok: true, filename: `${++n}.png` }));
});

describe("a carousel's files", () => {
  it("draws a slide at twice its size, and says what it had to leave out", async () => {
    const drawn = await drawSlide(carousel, 0, brand, new Map());
    const { width, height, format } = await sharp(drawn.png).metadata();
    expect([width, height, format, drawn.missing, drawn.gone]).toEqual([2160, 2700, "png", ["🥐"], []]);
    expect((await sharp(drawn.page.jpeg.data).metadata()).chromaSubsampling).toBe("4:4:4");
    expect(drawn.page.lines.map((l) => l.text)).toEqual(["Acme Bakery", "01 / 02", "Start early"]);
    expect((await drawSlide(carousel, 1, brand, new Map())).gone).toEqual(["gone"]);
  });

  it("keeps a PNG of every slide and one PDF of them all, in the brand's workspace", async () => {
    const files = await makeCarouselFiles(where, carousel, brand, new Map());
    expect(files).toEqual({ version: 4, pdf: "carousel.pdf", slides: ["1.png", "2.png"] });
    expect(store.storeWorkspaceImage.mock.calls.map(([tenant, workspace, , type]) => [tenant, workspace, type])).toEqual([["ten_A", "ws1", "image/png"], ["ten_A", "ws1", "image/png"]]);
    const [tenant, workspace, pdf] = store.storeWorkspacePdf.mock.calls[0]!;
    expect([tenant, workspace, pdf.toString("latin1").match(/\/Type \/Page\b/g)!.length]).toEqual(["ten_A", "ws1", 2]);
    expect(store.deleteWorkspaceAsset).not.toHaveBeenCalled();
  });

  it("keeps nothing when it can't keep everything", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.storeWorkspacePdf.mockResolvedValueOnce({ ok: false, reason: "store_failed" });
    expect(await makeCarouselFiles(where, carousel, brand, new Map())).toBeNull();
    expect(store.deleteWorkspaceAsset.mock.calls.map(([, , name]) => name)).toEqual(["1.png", "2.png"]);
  });

  it("keeps nothing and says it is busy when too many slides are waiting", async () => {
    store.storeWorkspaceImage.mockImplementationOnce(async () => {
      // Others fill the queue while the first slide is being stored.
      for (let i = 0; i < 40; i++) void inTurn(() => new Promise((done) => setTimeout(done, 1)));
      return { ok: true, filename: "1.png" };
    });
    await expect(makeCarouselFiles(where, carousel, brand, new Map())).rejects.toBeInstanceOf(DrawingBusyError);
    expect(store.deleteWorkspaceAsset.mock.calls).toEqual([["ten_A", "ws1", "1.png"]]);
  });

  it("deletes them all together", async () => {
    await deleteCarouselFiles(where.ctx, "ws1", { version: 1, pdf: "a.pdf", slides: ["1.png", "2.png"] });
    expect(store.deleteWorkspaceAsset.mock.calls.map(([, , name]) => name)).toEqual(["a.pdf", "1.png", "2.png"]);
  });
});
