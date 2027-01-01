// @vitest-environment jsdom
import { act, createElement, StrictMode, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAROUSEL_LIMITS as L, type Area, type CarouselSlide, type CarouselWords } from "@/lib/carousel/types";
import { ASK_WORDS, CAPTURE_WORDS, CHOOSE_WORDS, CROP_WORDS, EDITOR_WORDS as W, FIELD_WORDS, KIND_WORDS, SCREENSHOT_WORDS } from "@/lib/carousel/words";

// Somebody at work in the carousel editor: what is slow, what is quick, and leaving. A browser's
// pictures and boxes are made up here, as jsdom has none. How it all looks is for a real browser.
/** Vizzy's panel beside the editor, which says when the chat saved something. */
const shell = vi.hoisted(() => ({ tell: null as ((card: { kind: string; id: string }) => void) | null }));
vi.mock("@/components/admin/nav/ShellProvider", () => ({ useShell: () => ({ onCanvasSaved: subscribe }) }));
const subscribe = vi.hoisted(() => (listener: (card: { kind: string; id: string }) => void) => ((shell.tell = listener), () => void (shell.tell = null)));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
const WHOLE = { width: 1440, height: 900 };
/** Opening a picture, answered when the test says so. */
const opening = vi.hoisted(() => ({ sizes: [] as ((size: { width: number; height: number } | null) => void)[] }));
vi.mock("./pictureSize", () => ({ usePictureSize: () => WHOLE, sizeOf: () => new Promise((done) => opening.sizes.push(done)) }));
/** Finding the nearest gap, the same. */
const gaps = vi.hoisted(() => ({ asked: [] as { area: Area; sides: readonly string[]; outwards: boolean; answer: (area: Area) => void }[] }));
vi.mock("./greysOf", () => ({
  crossingsOn: async () => ({}),
  cleaned: (_src: string, _size: unknown, area: Area, sides: readonly string[], outwards: boolean) => new Promise((answer) => gaps.asked.push({ area, sides, outwards, answer })),
}));
const { CarouselEditor } = await import("./CarouselEditor");
const { CaptureScreen } = await import("./CaptureScreen");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const area: Area = { x: 100, y: 100, width: 400, height: 300 };
const screens = (more: object = {}): CarouselSlide => ({ id: "s1", kind: "screens", headline: "Old", cuts: [{ picture: "people", area }], ...more });
const second: CarouselSlide = { id: "s2", kind: "words", headline: "Two", points: ["Flour"] };

let root: Root;
/** What was saved last, and how the server answers a save. */
let kept: { base: number; carousel: CarouselWords } | null;
let save: (sent: { base: number; carousel: CarouselWords }) => Response | Promise<Response>;
/** What Vizzy was asked from the slide, each answered when the test says so, and what the chat saved meanwhile. */
let asks: { body: { slide: string; what: string; ask: string; carousel: CarouselWords }; answer: (body: object, status?: number) => Promise<void> }[];
let chat: (CarouselWords & { version: number }) | null;
const TAKEN = { ok: (base: number) => Response.json({ carousel: { version: base + 1, title: "", slides: [] } }) };

async function open(slides: CarouselSlide[], props: Partial<ComponentProps<typeof CarouselEditor>> = {}, wrap: (editor: ReactNode) => ReactNode = (editor) => editor) {
  const pictures = [{ id: "people", title: "People", kind: "screenshot" as const }, { id: "till", title: "The till", kind: "screenshot" as const }];
  await act(async () => root.render(wrap(createElement(CarouselEditor, { workspaceId: "ws_1", planId: "plan_1", nodeId: "hub", start: { title: "Bread", slides }, saved: true, version: 3, approved: false, body: "Words.", pictures, ...props }))));
}
const slow = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (name: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent === name);
const press = (name: string, within?: ParentNode) => act(async () => button(name, within)!.click());
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const field = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))!.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea")!;
const write = (label: string, text: string) =>
  act(async () => {
    const at = field(label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")!.set!.call(at, text);
    at.dispatchEvent(new Event("input", { bubbles: true }));
  });
const key = (name: string, more: KeyboardEventInit = {}) => act(async () => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more })));
/** The saved slide by its place, once typing has stopped. */
const saved = async (at = 0) => (await slow(1_000), kept!.carousel.slides[at] as unknown as { headline: string; cuts: { picture: string; area: Area; ring?: Area; fade?: boolean }[]; kind: string; points: string[] });

/** A grip or a box, held and moved in the picture's own pixels, all before the page is drawn again when `fast`. */
const hand = (type: string, at: HTMLElement, x: number, y: number) => at.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), { pointerId: 1 }));
const grip = (name: string) => document.querySelector<HTMLElement>(`[role="slider"][aria-label="${name}"]`)!;
const drag = async (at: HTMLElement, by: [number, number][]) => {
  await act(async () => void hand("pointerdown", at, 0, 0));
  await act(async () => {
    for (const [x, y] of by) hand("pointermove", at, x, y);
    hand("pointerup", at, ...by.at(-1)!);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  [opening.sizes, gaps.asked, kept, asks, chat] = [[], [], null, [], null];
  save = ({ base }) => TAKEN.ok(base);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/ask")) return new Promise<Response>((done) => asks.push({ body: JSON.parse(init.body as string), answer: (body, status = 200) => act(async () => done(Response.json(body, { status }))) }));
    if (!url.endsWith("/carousel")) return Response.json({ slides: [] });
    if (init.method !== "PUT") return Response.json({ carousel: chat });
    kept = JSON.parse(init.body as string);
    return save(kept!);
  });
  Object.assign(HTMLElement.prototype, { setPointerCapture: () => {} });
  // Every picture is as wide on screen as it is, so a pixel of one is a pixel of the other.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, ...WHOLE } as DOMRect);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  await vi.runAllTimersAsync();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("a picture that takes a moment", () => {
  it("says that it's opening, and is the one pressed last", async () => {
    await open([screens()]);
    await press(FIELD_WORDS.change);
    const [people, till] = [...dialog()!.querySelectorAll<HTMLElement>("li button")];
    await act(async () => people!.click());
    expect(people!.textContent).toContain(CHOOSE_WORDS.opening);
    await act(async () => till!.click());
    await act(async () => opening.sizes[0]!(WHOLE));
    expect([till!.textContent!.includes(CHOOSE_WORDS.opening), dialog()]).toEqual([true, expect.anything()]);
    await act(async () => opening.sizes[1]!(WHOLE));
    expect([dialog(), (await saved()).cuts[0]!.picture]).toEqual([null, "till"]);
  });

  it("changes nothing once its dialog was closed", async () => {
    await open([screens()]);
    await press(FIELD_WORDS.change);
    await act(async () => dialog()!.querySelectorAll<HTMLElement>("li button")[1]!.click());
    await key("Escape");
    await write(FIELD_WORDS.headline, "Typed after closing");
    await act(async () => opening.sizes[0]!(WHOLE));
    expect(await saved()).toMatchObject({ headline: "Typed after closing", cuts: [{ picture: "people" }] });
  });

  it("is kept private when it's new, as the dialog says, or not added", async () => {
    const [others, sent] = [fetch, vi.fn()];
    vi.stubGlobal("fetch", async (url: string, how: RequestInit) => {
      if (!url.endsWith("/upload")) return others(url, how);
      sent(Object.fromEntries((how.body as FormData).entries()));
      return Response.json({ error: "not_private", message: SCREENSHOT_WORDS.notPrivate }, { status: 409 });
    });
    Object.assign(URL, { createObjectURL: () => "blob:till", revokeObjectURL: () => {} });
    await open([screens()]);
    await press(FIELD_WORDS.change);
    const file = dialog()!.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(file, "files", { value: [new File(["x"], "till.png", { type: "image/png" })] });
    await act(async () => void file.dispatchEvent(new Event("change", { bubbles: true })));
    await press(CHOOSE_WORDS.keep);
    expect(sent.mock.calls).toMatchObject([[{ category: "screenshot", private: "true" }]]);
    expect(dialog()!.textContent).toContain(SCREENSHOT_WORDS.notPrivate);
  });

  it("leaves what was written while a side was still finding its gap", async () => {
    await open([screens()]);
    await drag(grip(`${CROP_WORDS.part}: ${CROP_WORDS.sides.right}`), [[40, 0]]);
    await write(FIELD_WORDS.headline, "Written meanwhile");
    await press(FIELD_WORDS.fade);
    await act(async () => gaps.asked[0]!.answer({ ...area, width: 432 }));
    expect(await saved()).toMatchObject({ headline: "Written meanwhile", cuts: [{ area: { ...area, width: 432 }, fade: true }] });
  });

  it("isn't put on another picture that took its place", async () => {
    await open([screens()]);
    await drag(grip(`${CROP_WORDS.part}: ${CROP_WORDS.sides.right}`), [[40, 0]]);
    await press(FIELD_WORDS.change);
    await act(async () => dialog()!.querySelectorAll<HTMLElement>("li button")[1]!.click());
    await act(async () => opening.sizes[0]!(WHOLE));
    await act(async () => gaps.asked[0]!.answer({ ...area, width: 432 }));
    expect((await saved()).cuts).toEqual([{ picture: "till", area: { x: 0, y: 0, ...WHOLE } }]);
  });
});

describe("a box in somebody's hand", () => {
  it("ends where the hand let go, however fast that was", async () => {
    await open([screens()]);
    await drag(grip(`${CROP_WORDS.part}: ${CROP_WORDS.sides.right}`), [[10, 0], [200, 0]]);
    expect(gaps.asked).toMatchObject([{ area: { ...area, width: 600 }, sides: ["right"], outwards: false }]);
    await act(async () => gaps.asked[0]!.answer(gaps.asked[0]!.area));
    expect((await saved()).cuts[0]!.area).toEqual({ ...area, width: 600 });
  });

  it("is a new cover too, and one moved a moment ago", async () => {
    await open([screens()]);
    await press(CROP_WORDS.coverNames);
    await drag(document.querySelector<HTMLElement>(".cursor-crosshair")!, [[5, 5], [60, 20]]);
    await saved();
    expect(kept!.carousel.covers).toEqual([{ picture: "people", x: 0, y: 0, width: 60, height: 20 }]);
    await drag(grip(`${CROP_WORDS.cover(1)}: ${CROP_WORDS.sides.right}`), [[10, 0], [40, 0]]);
    await saved();
    expect(kept!.carousel.covers).toEqual([{ picture: "people", x: 0, y: 0, width: 100, height: 20 }]);
  });

  it("keeps its size when all of it moves, and a ring's sides only go outwards", async () => {
    const ring = { x: 200, y: 200, width: 100, height: 50 };
    await open([screens({ cuts: [{ picture: "people", area, ring }] })]);
    const box = grip(`${CROP_WORDS.part}: ${CROP_WORDS.sides.right}`).parentElement!;
    await drag(box, [[30, 0]]);
    await act(async () => gaps.asked[0]!.answer(gaps.asked[0]!.area));
    await drag(grip(`${CROP_WORDS.ring}: ${CROP_WORDS.sides.left}`), [[-20, 0]]);
    expect(gaps.asked).toMatchObject([{ area: { ...area, x: 130 }, sides: [], outwards: false }, { area: { ...ring, x: 180, width: 120 }, sides: ["left"], outwards: true }]);
  });

  it("can be taken away when there's no room for another", async () => {
    const covers = Array.from({ length: L.covers }, (_, x) => ({ picture: "people", x, y: 0, width: 20, height: 20 }));
    await open([screens()], { start: { title: "Bread", slides: [screens()], covers } });
    await press(CROP_WORDS.coverNames);
    expect([document.body.textContent!.includes(CROP_WORDS.coversFull), document.querySelector(".cursor-crosshair")]).toEqual([true, null]);
    const third = button(CROP_WORDS.uncover(3))!;
    third.focus();
    await press(CROP_WORDS.uncover(3));
    // The keyboard stays by the picture: its button went, or is another cover's now.
    expect(document.activeElement!.querySelector("img")).not.toBeNull();
    await saved();
    expect(kept!.carousel.covers).toHaveLength(L.covers - 1);
  });
});

describe("the kinds of a slide", () => {
  it("still have what was written after a look at another slide", async () => {
    await open([{ ...second, id: "s1", points: ["Flour", "Water"] } as CarouselSlide, second]);
    await press(KIND_WORDS.close.name);
    await act(async () => document.querySelectorAll<HTMLElement>("ol button[aria-current]")[1]!.click());
    await act(async () => document.querySelectorAll<HTMLElement>("ol button[aria-current]")[0]!.click());
    await press(KIND_WORDS.words.name);
    expect(await saved()).toMatchObject({ kind: "words", points: ["Flour", "Water"] });
  });
});

describe("asking Vizzy to change a slide", () => {
  const box = () => document.querySelector<HTMLInputElement>(`input[aria-label^="${ASK_WORDS.title}"]`)!;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), text);
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
  const shorter: CarouselSlide = { ...second, headline: "Shorter" } as CarouselSlide;

  it("puts its answer on the slide that was asked about, as one step Undo takes back", async () => {
    await open([second, screens()]);
    await write(FIELD_WORDS.headline, "Typed first");
    await type("Say it shorter");
    await press(ASK_WORDS.ask);
    expect(asks[0]!.body).toMatchObject({ slide: "s2", what: "words", ask: "Say it shorter", carousel: { slides: [{ headline: "Typed first" }, { id: "s1" }] } });
    // Meanwhile they go on with another one.
    await act(async () => document.querySelectorAll<HTMLElement>("ol li button")[1]!.click());
    expect(document.body.textContent).toContain(ASK_WORDS.working(1));
    await write(FIELD_WORDS.headline, "Written meanwhile");
    await asks[0]!.answer({ slide: shorter, covers: [] });
    expect([(await saved(0)).headline, (await saved(1)).headline]).toEqual(["Shorter", "Written meanwhile"]);
    await press(W.undo);
    expect([(await saved(0)).headline, (await saved(1)).headline]).toEqual(["Typed first", "Written meanwhile"]);
  });

  it("keeps what was asked when nothing came of it, and says why", async () => {
    await open([second]);
    await type("Say it shorter");
    await press(ASK_WORDS.ask);
    await asks[0]!.answer({ error: "write_failed" }, 502);
    expect([box().value, document.querySelector('form [role="alert"]')!.textContent]).toEqual(["Say it shorter", ASK_WORDS.failed]);
    await press(ASK_WORDS.ask);
    await asks[1]!.answer({ error: "rate_limited" }, 429);
    expect(document.querySelector('form [role="alert"]')!.textContent).toBe(ASK_WORDS.rateLimited);
    await press(ASK_WORDS.ask);
    await asks[2]!.answer({ slide: shorter, covers: [] });
    expect([box().value, document.querySelector('form [role="status"]')!.textContent, kept]).toEqual(["", ASK_WORDS.made({}), null]);
  });

  it("changes only what was asked for on a slide they went on writing", async () => {
    await open([screens()]);
    await press(ASK_WORDS.suggest);
    await write(FIELD_WORDS.headline, "Written meanwhile");
    const cut = { picture: "people", area: { ...area, width: 700 } };
    await asks[0]!.answer({ slide: screens({ cuts: [cut] }), covers: [] });
    expect(await saved()).toMatchObject({ headline: "Written meanwhile", cuts: [cut] });
  });

  it("leaves a part they went on with themselves, and says so", async () => {
    await open([second]);
    await type("Say it shorter");
    await press(ASK_WORDS.ask);
    await write(FIELD_WORDS.headline, "Mine");
    await asks[0]!.answer({ slide: shorter, covers: [] });
    expect([(await saved()).headline, box().value, document.querySelector('form [role="alert"]')!.textContent]).toEqual(["Mine", "Say it shorter", ASK_WORDS.meanwhile]);
  });

  it("says all there is to know of what came of it", async () => {
    await open([screens({ cuts: [{ picture: "people", area }, { picture: "till", area }] })]);
    await press(ASK_WORDS.suggest);
    await asks[0]!.answer({ slide: screens(), covers: [], off: ["The till"], guessed: true, unseen: true });
    const said = document.querySelector('form [role="status"]')!.textContent!;
    for (const part of [ASK_WORDS.guessed, "It took off The till.", "check them for anyone's name", "Undo takes it back."]) expect(said).toContain(part);
  });

  it("leaves a slide they made another kind of meanwhile", async () => {
    await open([{ id: "s1", kind: "cover", headline: "Old", cut: { picture: "people", area } }]);
    await press(ASK_WORDS.suggest);
    await press(KIND_WORDS.screens.name);
    await asks[0]!.answer({ slide: { id: "s1", kind: "cover", headline: "Old", cut: { picture: "people", area: { ...area, width: 700 } } }, covers: [] });
    expect([(await saved()).kind, document.querySelector('form [role="alert"]')!.textContent]).toEqual(["screens", ASK_WORDS.meanwhile]);
  });

  it("keeps what is typed on each slide, and says on any of them that nothing came of it", async () => {
    await open([second, screens()]);
    const show = (at: number) => act(async () => document.querySelectorAll<HTMLElement>("ol li button")[at]!.click());
    await type("Say it shorter");
    await press(ASK_WORDS.ask);
    await show(1);
    await type("Show the till");
    await asks[0]!.answer({ error: "write_failed" }, 502);
    expect([box().value, document.querySelector('form [role="alert"]')!.textContent]).toEqual(["Show the till", ASK_WORDS.ofSlide(1, ASK_WORDS.failed)]);
    await write(FIELD_WORDS.headline, "A change here");
    expect(document.querySelector('form [role="alert"]')).not.toBeNull();
    await show(0);
    expect([box().value, document.querySelector('form [role="alert"]')!.textContent]).toEqual(["Say it shorter", ASK_WORDS.failed]);
  });

  it("suggests the crop of its screenshots, and covers somebody's details on every slide that shows them", async () => {
    await open([screens(), screens({ id: "s3" })]);
    await press(ASK_WORDS.suggest);
    expect([asks[0]!.body, button(ASK_WORDS.suggest)!.disabled]).toMatchObject([{ slide: "s1", what: "picture", ask: "" }, true]);
    const cut = { picture: "people", area: { ...area, width: 700 } };
    await asks[0]!.answer({ slide: screens({ cuts: [cut] }), covers: [{ picture: "people", x: 1, y: 2, width: 30, height: 10 }] });
    expect([(await saved()).cuts, kept!.carousel.covers]).toEqual([[cut], [{ picture: "people", x: 1, y: 2, width: 30, height: 10 }]]);
  });

  it("asks about the picture only where Vizzy can choose one", async () => {
    const pictures = [{ id: "people", title: "People", kind: "screenshot" as const }, { id: "logo", title: "A badge", kind: "graphic" as const }];
    const cut = (picture: string) => ({ picture, area });
    await open([second, screens({ id: "a", cuts: [cut("logo")] }), screens({ id: "b", cuts: [cut("people"), cut("people"), cut("people")] }), { id: "c", kind: "phone", headline: "", cut: cut("people") }, screens({ id: "d" })], { pictures });
    const offered = [];
    for (const at of [0, 1, 2, 3, 4]) {
      await act(async () => document.querySelectorAll<HTMLElement>("ol li button")[at]!.click());
      offered.push([!!button(ASK_WORDS.what.picture), !!button(ASK_WORDS.suggest)]);
    }
    expect(offered).toEqual([[false, false], [false, false], [false, false], [false, false], [true, true]]);
  });

  it("leaves Undo to its own box while something is typed there", async () => {
    await open([second]);
    await write(FIELD_WORDS.headline, "Changed");
    await type("Say it");
    box().focus();
    await key("z", { metaKey: true });
    expect((await saved()).headline).toBe("Changed");
    await type("");
    await key("z", { metaKey: true });
    expect((await saved()).headline).toBe("Two");
  });

  it("shows what Vizzy changed from the chat, unless something here isn't saved yet", async () => {
    await open([second]);
    chat = { version: 4, title: "Bread", slides: [shorter] };
    await act(async () => shell.tell!({ kind: "post_carousel", id: "another" }));
    expect(field(FIELD_WORDS.headline).value).toBe("Two");
    await act(async () => shell.tell!({ kind: "post_carousel", id: "hub" }));
    expect([field(FIELD_WORDS.headline).value, document.body.textContent!.includes(ASK_WORDS.fromChat)]).toEqual(["Shorter", true]);
    await press(W.undo);
    await slow(1_000);
    expect(kept).toMatchObject({ base: 4, carousel: { slides: [{ headline: "Two" }] } });

    await write(FIELD_WORDS.headline, "Mine, not saved yet");
    chat = { version: 9, title: "Bread", slides: [shorter] };
    save = () => Response.json({ error: "changed", carousel: chat }, { status: 409 });
    await act(async () => shell.tell!({ kind: "post_carousel", id: "hub" }));
    expect(field(FIELD_WORDS.headline).value).toBe("Mine, not saved yet");
    await slow(1_000);
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(W.changed);
  });
});

describe("leaving", () => {
  /** Follows the link back to the post. True when the page would have gone. */
  const follow = async () => {
    const link = document.querySelector<HTMLAnchorElement>("a[href]")!;
    let went = false;
    const onLink = (e: Event) => ((went = !e.defaultPrevented), e.preventDefault());
    link.addEventListener("click", onLink);
    await act(async () => link.click());
    link.removeEventListener("click", onLink);
    return went;
  };

  it("asks first when the last change isn't saved, and not otherwise", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await open([second]);
    expect([await follow(), ask.mock.calls]).toEqual([true, []]);
    for (const answer of [() => Response.json({ error: "too_big" }, { status: 413 }), () => Response.json({ error: "changed", carousel: { version: 9, title: "Theirs", slides: [] } }, { status: 409 })]) {
      save = answer;
      ask.mockReturnValue(false);
      await write(FIELD_WORDS.headline, `Mine ${ask.mock.calls.length}`);
      await slow(1_000);
      expect(await follow()).toBe(false);
      ask.mockReturnValue(true);
      expect(await follow()).toBe(true);
    }
    expect([ask.mock.calls.length, new Set(ask.mock.calls.flat())]).toEqual([4, new Set([W.leave])]);
  });

  it("still asks when somebody typed on after the save that failed, until one arrives", async () => {
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    const ok = save;
    await open([second]);
    save = () => Promise.reject(new Error("offline"));
    await write(FIELD_WORDS.headline, "A whole new line");
    await slow(1_000);
    await write(FIELD_WORDS.headline, "A whole new line.");
    expect([await follow(), ask.mock.calls.length]).toEqual([false, 1]);
    save = ok;
    await slow(1_000);
    expect([kept!.carousel.slides[0], await follow(), ask.mock.calls.length]).toEqual([expect.objectContaining({ headline: "A whole new line." }), true, 1]);
  });

  it("tells the page they go back to, once the last change is in", async () => {
    await open([second]);
    await act(async () => root.render(null));
    await slow(10);
    expect(nav.refresh).not.toHaveBeenCalled();

    let arrives = () => {};
    save = ({ base }) => new Promise((done) => (arrives = () => done(TAKEN.ok(base))));
    await open([second]);
    await write(FIELD_WORDS.headline, "The last thing");
    await act(async () => root.render(null));
    await slow(10);
    expect([(kept!.carousel.slides[0] as { headline: string }).headline, nav.refresh.mock.calls.length]).toEqual(["The last thing", 0]);
    arrives();
    await slow(10);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("the keyboard", () => {
  it("stays in an open dialog, and goes back to where it was", async () => {
    await open([screens()]);
    const opener = button(FIELD_WORDS.change)!;
    opener.focus();
    await press(FIELD_WORDS.change);
    expect(dialog()!.contains(document.activeElement)).toBe(true);
    const fields = [...dialog()!.querySelectorAll<HTMLElement>("button, input")];
    fields.at(-1)!.focus();
    await key("Tab");
    expect(document.activeElement).toBe(fields[0]);
    await key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(fields.at(-1));
    await key("Escape");
    expect(document.activeElement).toBe(opener);
  });

  it("goes into what was just added, so a space typed there can't add another", async () => {
    await open([second, { id: "s3", kind: "numbers", title: "Day 1", figures: [] }]);
    await press(FIELD_WORDS.addPoint);
    await slow(1);
    expect(document.activeElement!.getAttribute("aria-label")).toBe(FIELD_WORDS.point(2));
    await act(async () => document.querySelectorAll<HTMLElement>("ol button[aria-current]")[1]!.click());
    for (const [add, label] of [[FIELD_WORDS.addFigure, FIELD_WORDS.value], [FIELD_WORDS.addChart, FIELD_WORDS.chartTitle], [FIELD_WORDS.addBar, FIELD_WORDS.barLabel]] as const) {
      await press(add);
      await slow(1);
      expect(document.activeElement!.closest("label")!.textContent).toContain(label);
    }
  });

  it("stays by the pictures when the button that opened it has gone", async () => {
    await open([{ id: "s1", kind: "cover", headline: "Old" }]);
    button(FIELD_WORDS.choose)!.focus();
    await press(FIELD_WORDS.choose);
    await act(async () => dialog()!.querySelector<HTMLElement>("li button")!.click());
    await act(async () => opening.sizes[0]!(WHOLE));
    expect([button(FIELD_WORDS.choose), document.activeElement!.matches("[data-home]")]).toEqual([undefined, true]);
  });
});

describe("a shared screen", () => {
  const share = () => {
    const track = Object.assign(new EventTarget(), { stop: vi.fn() });
    return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
  };
  it("stops at once when whoever asked for it has closed the dialog", async () => {
    const { track, stream } = share();
    let choose = () => {};
    vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: () => new Promise((done) => (choose = () => done(stream))) } });
    await open([screens()]);
    await press(FIELD_WORDS.change);
    await press(CAPTURE_WORDS.open, dialog()!);
    await key("Escape");
    await act(async () => choose());
    expect([track.stop.mock.calls.length, dialog()]).toEqual([1, null]);
  });

  it("goes on while it shows, and stops when it goes, in development too", async () => {
    const [first, other] = [share(), share()];
    const show = (screen: MediaStream | null) => act(async () => root.render(screen && createElement(StrictMode, null, createElement(CaptureScreen, { screen, onTaken: () => {}, onAnother: () => {}, onCancel: () => {} }))));
    await show(first.stream);
    await slow(10);
    expect(first.track.stop).not.toHaveBeenCalled();
    await show(other.stream);
    await slow(10);
    expect([first.track.stop.mock.calls.length, other.track.stop.mock.calls.length]).toEqual([1, 0]);
    await show(null);
    await slow(10);
    expect(other.track.stop).toHaveBeenCalled();
  });
});
