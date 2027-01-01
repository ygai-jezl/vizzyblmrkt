import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addSlide, changeSlide, coverPicture, emptySlide, moveSlide, removeSlide } from "@/lib/carousel/edit";
import type { CarouselWords } from "@/lib/carousel/types";
import { LATER_MS, slideLooker, SOON_MS, type Looks } from "./looker";

const slide = (id: string, headline: string) => ({ ...emptySlide("words", id), headline }) as CarouselWords["slides"][number];
const start: CarouselWords = { title: "Bread", slides: [slide("a", "One"), slide("b", "Two"), slide("c", "Three")] };
const say = (id: string, headline: string, words = start) => changeSlide(words, id, (s) => ({ ...s, headline }) as typeof s);

let asked: { carousel: CarouselWords; only?: string[]; answer: () => Promise<void>; refuse: (status: number, error?: string) => Promise<void> }[];
let last: Looks;
let told: number;
/** What the slides on screen say. */
const shown = () => Object.fromEntries([...last.slides].map(([id, look]) => [id, look.alt]));
const settle = async () => void (await vi.advanceTimersByTimeAsync(0));
const soon = () => vi.advanceTimersByTimeAsync(SOON_MS);
const looker = () => slideLooker("/api/look", (looks) => ((last = looks), told++));

beforeEach(() => {
  vi.useFakeTimers();
  [asked, told] = [[], 0];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    expect([url, init.method]).toEqual(["/api/look", "POST"]);
    const { carousel, only } = JSON.parse(init.body as string) as { carousel: CarouselWords; only?: string[] };
    return new Promise<Response>((done) => {
      const looks = carousel.slides.flatMap((s, i) => (!only || only.includes(s.id) ? [{ id: s.id, alt: `${(s as { headline: string }).headline} ${i + 1}/${carousel.slides.length}` }] : []));
      asked.push({
        carousel,
        only,
        answer: () => (done(Response.json({ slides: looks, ...(only ? {} : { logos: { dark: "logo" }, brand: ["small_words"] }) })), settle()),
        refuse: (status, error) => (done(error ? Response.json({ error }, { status }) : new Response("<html>", { status })), settle()),
      });
    });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the slides on screen while somebody writes", () => {
  it("asks for all of them with the logos first, then only for the one that changed", async () => {
    const l = looker();
    l.want(start);
    await soon();
    expect(asked[0]!.only).toBeUndefined();
    await asked[0]!.answer();
    expect([last.logos, last.brand]).toEqual([{ dark: "logo" }, ["small_words"]]);
    expect(shown()).toEqual({ a: "One 1/3", b: "Two 2/3", c: "Three 3/3" });

    l.want({ ...start, title: "Another name" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked).toHaveLength(1);

    for (const text of ["T", "Tw", "Twice"]) {
      l.want(say("b", text));
      await vi.advanceTimersByTimeAsync(SOON_MS - 1);
    }
    await soon();
    expect(asked.map(({ only }) => only)).toEqual([undefined, ["b"]]);
    await asked[1]!.answer();
    expect(shown()).toEqual({ a: "One 1/3", b: "Twice 2/3", c: "Three 3/3" });
    expect([last.logos, last.brand]).toEqual([{ dark: "logo" }, ["small_words"]]);
  });

  it("asks one at a time, and catches up with what changed meanwhile", async () => {
    const l = looker();
    l.want(start);
    await soon();
    const first = say("a", "First");
    l.want(first);
    l.want(say("c", "Third", first));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked).toHaveLength(1);
    await asked[0]!.answer();
    // Something to look at meanwhile, even if it isn't the last word.
    expect(shown()).toMatchObject({ a: "One 1/3", c: "Three 3/3" });
    await soon();
    expect(asked[1]!.only).toEqual(["a", "c"]);
    await asked[1]!.answer();
    expect(shown()).toMatchObject({ a: "First 1/3", b: "Two 2/3", c: "Third 3/3" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(2);
  });

  it("asks again for the slides whose number changed", async () => {
    const l = looker();
    l.want(start);
    await soon();
    await asked[0]!.answer();
    l.want(moveSlide(start, "a", 1));
    await soon();
    expect(asked[1]!.only).toEqual(["b", "a"]);
    await asked[1]!.answer();
    const more = addSlide(moveSlide(start, "a", 1), slide("d", "Four"));
    l.want(more);
    await soon();
    expect(asked[2]!.only).toEqual(["d", "b", "a", "c"]);
    await asked[2]!.answer();
    l.want(removeSlide(more, "d"));
    await soon();
    expect(asked[3]!.only).toEqual(["b", "a", "c"]);
    await asked[3]!.answer();
    // The others keep their number when the last one goes, and each one says how many there are.
    l.want(removeSlide(moveSlide(start, "a", 1), "c"));
    await soon();
    expect(asked[4]!.only).toEqual(["b", "a"]);
  });

  it("tries again by itself when that can help, and otherwise waits for a change", async () => {
    const l = looker();
    l.want(start);
    await soon();
    await asked[0]!.refuse(429, "busy");
    expect(last).toMatchObject({ why: "busy", logos: {} });
    await vi.advanceTimersByTimeAsync(LATER_MS - 1);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await asked[1]!.refuse(500);
    expect(last.why).toBe("no_answer");
    await vi.advanceTimersByTimeAsync(LATER_MS);
    // It never had the logos, so it asks for everything again.
    expect(asked[2]!.only).toBeUndefined();
    await asked[2]!.refuse(409, "font_too_detailed");
    expect(last.why).toBe("font_too_detailed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(asked).toHaveLength(3);
    l.want(say("a", "Uno"));
    await soon();
    await asked[3]!.answer();
    expect(last.why).toBeUndefined();
    expect(shown()).toMatchObject({ a: "Uno 1/3" });
  });

  it("asks for nothing when there are no slides, or once the editor has closed", async () => {
    const l = looker();
    l.want({ title: "", slides: [] });
    await vi.advanceTimersByTimeAsync(5_000);
    l.want(start);
    l.stop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked).toHaveLength(0);
    l.want(start);
    await soon();
    l.stop();
    await asked[0]!.refuse(429, "busy");
    await vi.advanceTimersByTimeAsync(60_000);
    expect([asked.length, told]).toEqual([1, 1]);
  });

  it("asks again for the slides with a picture when a name is covered or Brand says something new about one", async () => {
    const area = { x: 0, y: 0, width: 9, height: 9 };
    const words: CarouselWords = { ...start, slides: [start.slides[0]!, { id: "p", kind: "cover", headline: "People", cut: { picture: "one", area } }, start.slides[2]!] };
    const l = looker();
    const pictures = [{ id: "one" }];
    l.want(words, pictures);
    await soon();
    await asked[0]!.answer();
    l.want({ ...words, title: "Another name" }, pictures);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked).toHaveLength(1);

    const covered = coverPicture(words, "one", [area]);
    l.want(covered, pictures);
    await soon();
    expect([asked[1]!.only, asked[1]!.carousel.covers]).toEqual([["p"], [{ picture: "one", ...area }]]);
    // Said while the last look is still on its way, so it takes another.
    l.want(covered, [{ id: "one", madeUp: true }]);
    await asked[1]!.answer();
    await soon();
    expect(asked[2]!.only).toEqual(["p"]);
    await asked[2]!.answer();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(asked).toHaveLength(3);
  });
});
