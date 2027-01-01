import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiUsage } from "@/lib/agents/gemini";
import { DrawingBusyError } from "../draw/queue";
import type { Advice } from "../checks";
import type { CarouselSlide, CarouselWords } from "../types";
import { px, testScreen } from "./testing";

// The look itself. What its fixes may do is tested with them (crops.test.ts, story.test.ts).
const files = vi.hoisted(() => ({ drawSlide: vi.fn() }));
vi.mock("../files", () => files);
vi.mock("../draw/images", async (importOriginal) => ({ ...(await importOriginal<object>()), forModel: async (png: Uint8Array) => ({ image: png, mimeType: "image/jpeg" }) }));
vi.mock("./fit", () => ({ fitted: (slide: CarouselSlide) => slide }));

const { lookOver } = await import("./look");

const usage = { words: {} as AiUsage, crops: {} as AiUsage };
const facts = { brandName: "Crumbwick", language: "en", post: "We bake 310 loaves a day.", ask: "", voice: "", guidelines: "", skills: "", audience: "", knowledge: "", screens: [] };
const screen = testScreen([
  { name: "the orders", kind: "table", words: "Orders", area: px(100, 100, 600, 400) },
  { name: "the first order", kind: "row", words: "Cafe Sol", area: px(110, 120, 560, 40) },
  { name: "the ovens", kind: "card", words: "Ovens", area: px(800, 100, 500, 300) },
]);
const all = px(0, 0, 1440, 900);
const words: CarouselWords = {
  title: "A day",
  slides: [
    { id: "s1", kind: "cover", headline: "Up before you.", cut: { picture: screen.id, area: all } },
    { id: "s2", kind: "screens", headline: "The ovens are on at four.", cuts: [{ picture: screen.id, area: all }] },
    { id: "s3", kind: "words", headline: "We knead by hand.", points: [] },
  ],
};
type Said = { slide: number; fix: "picture" | "words"; wish: string };
const say = (...slides: Said[]) => JSON.stringify({ slides: slides.map((each) => ({ wrong: "it stops the reader", ...each })) });
const answers = { look: [] as string[], crops: JSON.stringify({ crops: [{ parts: ["a3"], why: "" }], ring: "" }) as string | null, rewrite: JSON.stringify({ headline: "We knead every loaf by hand.", line: "", points: [], figures: [], ask: "" }) as string | null };
const ask = vi.fn(async (prompt: string, _options?: unknown) => (prompt.startsWith("You look over") ? (answers.look.shift() ?? say()) : prompt.startsWith("This is one slide") ? answers.rewrite : answers.crops));
const looks = () => ask.mock.calls.filter(([prompt]) => prompt.startsWith("You look over")).map(([prompt]) => prompt);
const draws = (advice: Record<number, Advice[]> = {}, missing: Record<number, string[]> = {}) => files.drawSlide.mockImplementation(async (_: unknown, index: number) => ({ png: Buffer.from([index]), missing: missing[index] ?? [], gone: [], advice: advice[index] ?? [] }));
const look = (more: object = {}, screens = new Map([[screen.id, screen]])) => lookOver({ words, brand: {} as never, open: async () => null, screens, facts }, { ask: ask as never, usage, until: Date.now() + 90_000, ...more });

beforeEach(() => {
  ask.mockClear();
  files.drawSlide.mockClear();
  draws();
  Object.assign(answers, { look: [], crops: JSON.stringify({ crops: [{ parts: ["a3"], why: "" }], ring: "" }), rewrite: JSON.stringify({ headline: "We knead every loaf by hand.", line: "", points: [], figures: [], ask: "" }) });
});

describe("looking over the slides Vizzy made", () => {
  it("leaves slides alone that work, after one look at all of them", async () => {
    expect(await look()).toEqual({ words, fixed: [], seen: true });
    expect(files.drawSlide.mock.calls.map(([, index]) => index)).toEqual([0, 1, 2]);
    expect(looks()).toHaveLength(1);
    expect(looks()[0]).toContain("Slide 2 | words and a picture | The ovens are on at four.\nSlide 3 | words | We knead by hand.");
  });

  it("shows another part of a picture, or says it another way, and looks again at only those", async () => {
    answers.look = [say({ slide: 2, fix: "picture", wish: "Show the ovens." }, { slide: 3, fix: "words", wish: "Say what is kneaded." })];
    const { words: now, fixed } = await look();
    expect(fixed).toEqual([2, 3]);
    const [cover, ovens, knead] = now.slides;
    expect(cover).toBe(words.slides[0]);
    expect((ovens as Extract<CarouselSlide, { kind: "screens" }>).cuts[0]!.area.x).toBeGreaterThan(1500);
    expect(knead).toMatchObject({ id: "s3", headline: "We knead every loaf by hand." });
    expect(files.drawSlide.mock.calls.map(([, index]) => index)).toEqual([0, 1, 2, 1, 2]);
    expect(ask.mock.calls.find(([prompt]) => prompt.startsWith("You choose"))![0]).toContain("Show the ovens.");
  });

  it("takes a picture off when no part of it shows what the slide says, and never off the cover", async () => {
    answers.look = [say({ slide: 1, fix: "picture", wish: "Show the till." }, { slide: 2, fix: "picture", wish: "Show the till." })];
    answers.crops = JSON.stringify({ crops: [], ring: "none" });
    const { words: now, fixed } = await look();
    expect(fixed).toEqual([2]);
    expect(now.slides[0]).toBe(words.slides[0]);
    expect(now.slides[1]).toEqual({ id: "s2", kind: "words", headline: "The ovens are on at four.", points: [] });
  });

  it("keeps the headline of a slide with a picture, which is a step of the story, unless it's too long to read", async () => {
    answers.look = [say({ slide: 2, fix: "words", wish: "Say it's a list." })];
    answers.rewrite = JSON.stringify({ headline: "A list of ovens.", line: "All of them, by size.", points: [], figures: [], ask: "" });
    expect((await look()).words.slides[1]).toMatchObject({ headline: "The ovens are on at four.", line: "All of them, by size." });
    draws({ 1: ["tiny_words"] });
    answers.look = [];
    expect((await look()).words.slides[1]).toMatchObject({ headline: "A list of ovens." });
  });

  it("stops after two rounds, whatever is still said", async () => {
    answers.look = [say({ slide: 3, fix: "words", wish: "a" }), say({ slide: 3, fix: "words", wish: "b" }), say({ slide: 3, fix: "words", wish: "c" })];
    expect((await look()).fixed).toEqual([3]);
    expect(looks()).toHaveLength(2);
  });

  it("starts no round there is no time for", async () => {
    expect(await look({ until: Date.now() + 25_000 })).toEqual({ words, fixed: [], seen: false });
    expect(files.drawSlide).not.toHaveBeenCalled();
    // Enough for the first, and then the clock has moved on.
    answers.look = [say({ slide: 3, fix: "words", wish: "a" })];
    let at = 0;
    files.drawSlide.mockImplementation(async (_: unknown, index: number) => ((at += 10_000), { png: Buffer.from([index]), missing: [], gone: [], advice: [] }));
    expect((await look({ now: () => at, until: 50_000 })).fixed).toEqual([3]);
    expect(looks()).toHaveLength(1);
  });

  it("doesn't put right small words that were meant, as on all of a diagram", async () => {
    draws({ 1: ["tiny_picture"] });
    const flow = testScreen([{ name: "the day", kind: "diagram", words: "Orders", area: px(100, 100, 1200, 700) }]);
    expect((await look({}, new Map([[screen.id, flow]]))).fixed).toEqual([]);
    expect(looks()[0]).not.toContain("too small to read");
  });

  it("never takes a picture off for its size, and leaves one as wide as it may be", async () => {
    answers.crops = JSON.stringify({ crops: [], ring: "none" });
    const small: CarouselWords = { ...words, slides: words.slides.map((each) => (each.kind === "screens" ? { ...each, cuts: [{ picture: screen.id, area: px(100, 100, 300, 200) }] } : each)) };
    const over = () => lookOver({ words: small, brand: {} as never, open: async () => null, screens: new Map([[screen.id, screen]]), facts }, { ask: ask as never, usage, until: Date.now() + 90_000 });
    const chose = () => ask.mock.calls.filter(([prompt]) => prompt.startsWith("You choose"));
    draws({ 1: ["soft_picture"] });
    // Whether the model says it as well, or only the code.
    for (const said of [say(), say({ slide: 2, fix: "picture", wish: "Show more of it." })]) {
      answers.look = [said];
      expect((await over()).words.slides[1]).toBe(small.slides[1]);
    }
    expect(chose()).toHaveLength(2);
    expect(chose()[0]![0]).not.toContain("answer with no crops");
    expect((await look()).fixed).toEqual([]);
    expect(chose()).toHaveLength(2);
  });

  it("says what code measured, and puts it right even when the model says nothing", async () => {
    draws({ 1: ["tiny_picture", "say_what_it_shows"] }, { 2: ["🥐"] });
    answers.look = ["not an answer"];
    const { fixed, seen } = await look();
    expect(seen).toBe(false);
    expect(looks()[0]).toContain("- Slide 2: the words in its picture come out too small to read on a phone.\n- Slide 3: the brand's letters have no 🥐.");
    expect(fixed).toEqual([2, 3]);
  });

  it("keeps a slide as it was when its fix doesn't hold", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(answers, { crops: null, rewrite: null, look: [say({ slide: 1, fix: "picture", wish: "a" }, { slide: 3, fix: "words", wish: "b" }, { slide: 9, fix: "words", wish: "c" })] });
    expect(await look()).toEqual({ words, fixed: [], seen: true });
    // A slide with no picture has nothing else to show.
    answers.look = [say({ slide: 3, fix: "picture", wish: "a" })];
    expect(await look()).toEqual({ words, fixed: [], seen: true });
  });

  it("says nobody saw them when the slides can't be drawn now, and keeps what it put right before that", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    files.drawSlide.mockRejectedValue(new DrawingBusyError());
    expect(await look()).toEqual({ words, fixed: [], seen: false });
    draws();
    answers.look = [say({ slide: 3, fix: "words", wish: "a" })];
    files.drawSlide.mockResolvedValueOnce({ png: Buffer.from([0]), missing: [], gone: [], advice: [] }).mockResolvedValueOnce({ png: Buffer.from([1]), missing: [], gone: [], advice: [] }).mockResolvedValueOnce({ png: Buffer.from([2]), missing: [], gone: [], advice: [] }).mockRejectedValue(new DrawingBusyError());
    const { words: now, fixed, seen } = await look();
    expect([now.slides[2], fixed, seen]).toMatchObject([{ headline: "We knead every loaf by hand." }, [3], true]);
  });

  it("takes no figure from a wish of Vizzy's own, which may come from a picture", async () => {
    answers.look = [say({ slide: 3, fix: "words", wish: "Say that 436 people signed up." })];
    answers.rewrite = JSON.stringify({ headline: "436 people signed up.", line: "", points: [], figures: [], ask: "" });
    expect(await look()).toMatchObject({ words, fixed: [] });
  });

  it("gives a fix no more time than is left", async () => {
    answers.look = [say({ slide: 2, fix: "picture", wish: "Show the ovens." })];
    let at = 0;
    files.drawSlide.mockImplementation(async (_: unknown, index: number) => ((at += 10_000), { png: Buffer.from([index]), missing: [], gone: [], advice: [] }));
    await look({ now: () => at, until: 42_000 });
    const [, options] = ask.mock.calls.find(([prompt]) => prompt.startsWith("You choose"))! as unknown as [string, { timeoutMs: number }];
    expect(options.timeoutMs).toBeLessThanOrEqual(12_000);
  });
});
