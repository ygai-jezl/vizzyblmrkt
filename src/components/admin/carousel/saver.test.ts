import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Carousel, CarouselWords } from "@/lib/carousel/types";
import { leaves } from "@/components/admin/saving/versionSaver";
import { carouselSaver, type Saving } from "./saver";

const words = (title: string): CarouselWords => ({ title, slides: [] });
const theirs: Carousel = { version: 9, title: "Theirs", slides: [] };

/** Each save as it arrives, answered when the test says so. */
let sent: { base: number; title: string; keepalive: boolean; answer: (status: number, body?: object) => Promise<void>; lose: () => Promise<void> }[];
let last: Saving;
const settle = async () => void (await vi.advanceTimersByTimeAsync(0));
const saver = (version = 3) => carouselSaver("/api/carousel", version, (saving) => (last = saving));

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    expect([url, init.method]).toEqual(["/api/carousel", "PUT"]);
    const { base, carousel } = JSON.parse(init.body as string) as { base: number; carousel: CarouselWords };
    return new Promise<Response>((done, fail) => {
      sent.push({
        base,
        title: carousel.title,
        keepalive: !!init.keepalive,
        answer: (status, body) => (done(body ? Response.json(body, { status }) : new Response("<html>", { status })), settle()),
        lose: () => (fail(new TypeError("offline")), settle()),
      });
    });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const kept = (version: number) => [200, { carousel: { version, title: "", slides: [] } }] as const;

describe("a newer version from elsewhere", () => {
  it("is gone on from when everything here is saved, and never otherwise", async () => {
    const s = saver();
    expect([s.adopt(3), s.adopt(2), s.adopt(5), last.version]).toEqual([false, false, true, 5]);
    s.edited(words("Mine"));
    expect(s.adopt(6)).toBe(false);
    await vi.advanceTimersByTimeAsync(700);
    expect([sent[0]!.base, s.adopt(6)]).toEqual([5, false]);
  });
});

describe("saving a carousel while somebody writes it", () => {
  it("waits for typing to stop, then saves the last words over the version they changed", async () => {
    const s = saver();
    for (const title of ["B", "Br", "Bread"]) {
      s.edited(words(title));
      await vi.advanceTimersByTimeAsync(400);
    }
    expect([sent.length, last.status, last.atRisk]).toEqual([0, "waiting", false]);
    await vi.advanceTimersByTimeAsync(400);
    expect(sent).toMatchObject([{ base: 3, title: "Bread", keepalive: false }]);
    expect(last).toEqual({ status: "saving", version: 3, atRisk: true });
    await sent[0]!.answer(...kept(4));
    expect(last).toEqual({ status: "saved", version: 4, atRisk: false });
  });

  it("saves what changed during a save after it, over the version that save made, never two at once", async () => {
    const s = saver();
    s.edited(words("One"));
    await vi.advanceTimersByTimeAsync(700);
    s.edited(words("Two"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(1);
    await sent[0]!.answer(...kept(4));
    expect([sent.length, last.status]).toEqual([1, "waiting"]);
    await vi.advanceTimersByTimeAsync(700);
    expect(sent[1]).toMatchObject({ base: 4, title: "Two" });
  });

  it("says why a save failed, and tries it again when asked or when something changes", async () => {
    const s = saver();
    s.edited(words("One"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[0]!.answer(413, { error: "too_big" });
    expect(last).toEqual({ status: "failed", version: 3, atRisk: true, why: "too_big" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);

    const settled = s.now();
    expect(sent[1]).toMatchObject({ base: 3, title: "One" });
    await sent[1]!.lose();
    expect(await settled).toMatchObject({ status: "failed", why: "no_answer" });

    s.edited(words("Two"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[2]!.answer(500);
    expect(last).toMatchObject({ status: "failed", why: "no_answer" });
    void s.now();
    await sent[3]!.answer(...kept(4));
    expect(last).toEqual({ status: "saved", version: 4, atRisk: false });
  });

  it("answers whoever waits for it once everything is saved, what changed meanwhile too", async () => {
    const s = saver();
    expect(await s.now()).toMatchObject({ status: "saved", version: 3 });
    expect(sent).toHaveLength(0);
    s.edited(words("One"));
    const tell = vi.fn();
    void s.now().then(tell);
    s.edited(words("Two"));
    await sent[0]!.answer(...kept(4));
    expect(tell).not.toHaveBeenCalled();
    expect(sent[1]).toMatchObject({ base: 4, title: "Two" });
    await sent[1]!.answer(...kept(5));
    expect(tell.mock.calls).toEqual([[{ status: "saved", version: 5, atRisk: false }]]);
  });

  it("stops when somebody else saved, until the person has chosen, and then saves over theirs", async () => {
    const s = saver();
    s.edited(words("Mine"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[0]!.answer(409, { error: "changed", carousel: theirs });
    expect(last).toEqual({ status: "conflict", version: 3, atRisk: true, theirs });
    s.edited(words("Mine again"));
    expect(await s.now()).toMatchObject({ status: "conflict" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(1);

    s.chosen();
    expect(last).toEqual({ status: "saved", version: 9, atRisk: false });
    s.edited(words("Mine again"));
    await vi.advanceTimersByTimeAsync(700);
    expect(sent[1]).toMatchObject({ base: 9, title: "Mine again" });
  });

  it("knows its own save again when only the answer was lost, and goes on over it", async () => {
    const s = saver();
    for (const [i, title] of [" One ", "Two"].entries()) {
      s.edited(words(title));
      await vi.advanceTimersByTimeAsync(700);
      await sent[i]!.lose();
    }
    s.edited(words("Three"));
    const settled = s.now();
    // The first of them had arrived, and the server keeps it without the spaces.
    await sent[2]!.answer(409, { error: "changed", carousel: { ...theirs, version: 4, title: "One" } });
    expect(sent[3]).toMatchObject({ base: 4, title: "Three" });
    await sent[3]!.answer(...kept(5));
    expect(await settled).toEqual({ status: "saved", version: 5, atRisk: false });

    // Once one was answered, the ones before it say nothing any more.
    s.edited(words("Four"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[4]!.lose();
    void s.now();
    await sent[5]!.answer(...kept(6));
    s.edited(words("Five"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[6]!.answer(409, { error: "changed", carousel: { ...theirs, title: "Four" } });
    expect(last.status).toBe("conflict");
  });

  it("still asks when somebody else's words came in after a lost answer", async () => {
    const s = saver();
    s.edited(words("Mine"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[0]!.lose();
    void s.now();
    await sent[1]!.answer(409, { error: "changed", carousel: theirs });
    expect(last).toMatchObject({ status: "conflict", theirs });
  });

  it("tries again by itself when the connection is back, and only then", async () => {
    const s = saver();
    s.online();
    s.edited(words("One"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[0]!.lose();
    s.online();
    await sent[1]!.answer(413, { error: "too_big" });
    s.online();
    expect([sent.length, last.why]).toEqual([2, "too_big"]);
  });

  it("starts from nothing when somebody else took the carousel away", async () => {
    const s = saver();
    s.edited(words("Mine"));
    await vi.advanceTimersByTimeAsync(700);
    await sent[0]!.answer(409, { error: "changed", carousel: null });
    expect(last).toMatchObject({ status: "conflict", theirs: null });
    s.chosen();
    expect(last).toEqual({ status: "saved", version: 0, atRisk: false });
  });

  it("saves at once when they leave, and lets the browser finish it", async () => {
    const s = saver();
    s.edited(words("One"));
    s.leaving(true);
    expect(sent).toMatchObject([{ title: "One", keepalive: true }]);
    s.edited(words("Two"));
    await sent[0]!.answer(...kept(4));
    expect(sent[1]).toMatchObject({ base: 4, title: "Two", keepalive: true });
    await sent[1]!.answer(500);
    expect(sent).toHaveLength(2);

    s.leaving(false);
    s.edited(words("é".repeat(40_000)));
    s.leaving(true);
    expect(sent[2]!.keepalive).toBe(false);
  });
});

describe("a click that leaves the page", () => {
  const here = "http://localhost/admin/carousel?post=hub";
  const click = (link: { href?: string; target?: string; download?: boolean } | null, keys: object = {}) => {
    const found = link && { href: "http://localhost/admin", target: "", hasAttribute: () => !!link.download, ...link };
    return leaves({ target: { closest: () => found } as unknown as EventTarget, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...keys }, here);
  };
  it("is one on a link to another page, in this tab", () => {
    expect([click({}), click({ target: "_self" })]).toEqual([true, true]);
    for (const other of [click(null), click({ target: "_blank" }), click({ download: true }), click({ href: `${here}#slides` }), click({}, { metaKey: true }), click({}, { ctrlKey: true }), click({}, { shiftKey: true }), click({}, { button: 1 })]) expect(other).toBe(false);
  });
});
