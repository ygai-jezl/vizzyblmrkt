// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { releaseGraph } from "@/lib/pressReleases/kind";
import { wrenfold } from "@/lib/pressReleases/testing/wrenfold";
import { releaseWordsOf, type Release } from "@/lib/pressReleases/types";
import { RELEASE_CHECK_WORDS, RELEASE_COPY_WORDS, RELEASE_MISSING_WORDS, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { PieceSkillsSchema } from "@/lib/types/brandSkill";
import { ContentPlanSchema } from "@/lib/types/contentPlan";

/** Somebody at work on a press release: its real page and the real APIs behind it, on a made-up brand. Only the AI and the sign in are stood in for. */
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn(), requireAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/search/writeThrough", () => ({ indexPlanAfterSave: vi.fn(), removePlanAfterDelete: vi.fn() }));
const model = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), generateJsonWithSchema: model }));
vi.mock("@/lib/agents/knowledgeRetrieval", async (importOriginal) => ({ ...(await importOriginal<object>()), retrieveSemanticKnowledgeContext: vi.fn(async () => null) }));
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav, notFound: () => { throw new Error("not found"); } }));

const { default: ReleasePage } = await import("@/app/admin/workspace/[workspaceId]/create/[planId]/release/page");
const release = await import("@/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/release/route");
const approve = await import("@/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/release/approve/route");
const write = await import("@/app/api/admin/workspace/[workspaceId]/content-plans/[planId]/release/write/route");
const details = await import("@/app/api/admin/press-details/route");
const { approveRelease, keepReleaseNews, saveRelease } = await import("@/lib/tenant/workspaceContent");
const { savePressContact } = await import("@/lib/pressReleases/details");
const { mayLeave, mayLeaveBrand } = await import("@/components/admin/saving/leaving");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const admin = { tenantId: "ten_wrenfold", region: "us" as const, source: "idtoken" as const, userId: "usr_admin", role: "admin" as const };
const member = { ...admin, userId: "usr_member", role: "member" as const };
const BRAND = { company: "Wrenfold Cycles", language: "en" };
const NEWS = "From Monday our repair van stops in 12 villages with no bike shop. Ida Marsh, our founder, is behind it.";
const ANSWER = {
  headline: "Wrenfold Cycles Sends a Repair Van to 12 Villages",
  place: "",
  date: "",
  opening: "From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop.",
  blocks: [{ kind: "quote", text: "So we're coming to them.", person: "Ida Marsh", role: "founder" }, { kind: "words", text: "It has mended 900 bikes." }],
  about: "Wrenfold Cycles mends bikes.",
};
const PATH = "workspaces/ws_1/content_plans";
const at = { workspaceId: "ws_1", planId: "plan_1" };

let db: FakeFirestore;
let root: Root;
/** Every call the page made, what answers in place of the real API when the test says so, and the answers that get lost on their way back. */
let sent: string[];
let instead: ((call: string) => Response | Promise<Response> | null) | null;
let lost: string | null;

const seed = (stored?: Release) =>
  db.seed(PATH, "plan_1", ContentPlanSchema.parse({
    id: "plan_1", tenantId: "ten_wrenfold", workspaceId: "ws_1", name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: NEWS }, knowledge: {}, topology: { hubChannel: "press_release" },
    graph: { nodes: releaseGraph({ name: "Repair van", spark: NEWS }).nodes.map((n) => (stored ? { ...n, release: stored, body: "Kept.", status: stored.approved ? "approved" : "generated" } : n)), edges: [] }, createdAt: "2027-02-01T09:00:00.000Z", updatedAt: "2027-02-01T09:00:00.000Z",
  }));
const stored = () => ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes[0]!;
const as = (who: typeof admin | typeof member) => (session.getAdminContext.mockResolvedValue(who), session.requireAdminContext.mockResolvedValue(who));
/** Somebody else's save of the release, over that version. */
const byIda = (headline: string, base: number) => saveRelease(member, at, { ...releaseWordsOf(wrenfold()), headline }, base, BRAND, { byPerson: true }, db);
/** The page, or the same one asked for again, as a refresh does it. */
const open = async () => {
  const page = await ReleasePage({ params: Promise.resolve(at) });
  await act(async () => root.render(page));
};
const wait = (ms = 1_000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name || b.textContent === name);
const press = async (name: string) => (await act(async () => button(name)!.click()), await wait(50));
/** A field by its name: words changed where they are read, or a box with a label of its own, such as the news. */
const field = (label: string, nth = 0): HTMLElement =>
  document.querySelectorAll<HTMLElement>(`[aria-label="${label}"]:is(input, [role=textbox])`)[nth] ?? [...document.querySelectorAll("label")].filter((l) => l.textContent?.startsWith(label))[nth]!.querySelector<HTMLElement>("input, textarea")!;
const isBox = (el: HTMLElement): el is HTMLInputElement | HTMLTextAreaElement => el.matches("input, textarea");
const said = (label: string, nth?: number) => {
  const at = field(label, nth);
  return isBox(at) ? at.value : at.textContent!;
};
/** As a browser does it: the words change on screen, and the field says so. `composing`: by a keyboard that is still putting a word together. */
const type = (label: string, value: string, { nth, composing = false }: { nth?: number; composing?: boolean } = {}) =>
  act(async () => {
    const at = field(label, nth);
    if (isBox(at)) Object.getOwnPropertyDescriptor(Object.getPrototypeOf(at), "value")!.set!.call(at, value);
    else at.textContent = value;
    at.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: composing }));
  });
/** What stands in a field while it is empty. */
const gapIn = (label: string, nth?: number) => (said(label, nth).trim() ? null : field(label, nth).dataset.gap);
/** The first line, as it reads. */
const firstLine = () => document.querySelector("strong")!.textContent;
const ids = () => [...document.querySelectorAll<HTMLElement>("li [role=textbox]")].map((f) => f.id);
/** What has the keyboard, by its name. */
const keyboardOn = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;
/** A key pressed where the keyboard is, and whether the page kept the browser from acting on it. */
const key = async (name: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more });
  await act(async () => void document.activeElement!.dispatchEvent(e));
  return e.defaultPrevented;
};
/** Where the caret is: how many characters are before it in the field that has the keyboard. */
const caret = () => {
  const range = document.createRange();
  range.selectNodeContents(document.activeElement!);
  range.setEnd(getSelection()!.focusNode!, getSelection()!.focusOffset);
  return range.toString().length;
};
/** The page closed, and opened again. */
const reopen = async () => {
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await open();
};
/** A mouse's click, which says which one of a quick row it is and where it was. */
const click = (on: Element, more: MouseEventInit = {}) => act(async () => void on.dispatchEvent(new MouseEvent("click", { bubbles: true, ...more })));
/** Pressed with the keyboard, so it has it first. */
const pressKey = async (name: string) => (await act(async () => button(name)!.focus()), await press(name));
const undoKeyIn = async (label: string) => (await act(async () => field(label).focus()), key("z", { metaKey: true }));

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2027-02-01T09:00:00.000Z") });
  vi.stubEnv("PRESS_RELEASES_ENABLED", "true");
  [db, sent, instead, lost] = [new FakeFirestore(), [], null, null];
  store.db = db;
  seedBrand(db, "ten_wrenfold", { tenantName: "Wrenfold Cycles" });
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_wrenfold", name: "News" });
  seed();
  as(admin);
  model.mockReset().mockResolvedValue(JSON.stringify(ANSWER));
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const call = `${init.method} ${path.replace("/api/admin/workspace/ws_1/content-plans/plan_1/", "").split("?")[0]}`;
    sent.push(call);
    const canned = instead?.(call);
    if (canned) return canned;
    const req = new Request(`http://localhost${path}`, init);
    const params = { params: Promise.resolve(at) };
    const answers: Record<string, () => Promise<Response>> = {
      "GET release": () => release.GET(req, params),
      "PUT release": () => release.PUT(req, params),
      "POST release/approve": () => approve.POST(req, params),
      "POST release/write": () => write.POST(req, params),
      "PUT /api/admin/press-details": () => details.PUT(req),
      "DELETE /api/admin/press-details": () => details.DELETE(req),
    };
    if (!answers[call]) throw new Error(`nothing answers ${call}`);
    const answer = await answers[call]();
    if (call === lost) throw new TypeError("offline");
    return answer;
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  await vi.runAllTimersAsync();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a new press release", () => {
  it("starts from its news, is written by the AI, and says what is left to do", async () => {
    await open();
    expect(said(W.news)).toBe(NEWS);
    expect(button(W.approve)).toBeUndefined();
    await type(W.news, `${NEWS} A service costs £35.`);
    await press(W.write);
    expect(ContentPlanSchema.parse(db.raw(PATH, "plan_1")).scope.spark).toBe(`${NEWS} A service costs £35.`);
    expect(said(W.headline)).toBe(ANSWER.headline);
    for (const say of [RELEASE_MISSING_WORDS.place, RELEASE_MISSING_WORDS.date, RELEASE_MISSING_WORDS.agreed("Ida Marsh"), RELEASE_CHECK_WORDS.number("900"), RELEASE_CHECK_WORDS.contact]) expect(text()).toContain(say);
    expect(button(W.approve)!.disabled).toBe(true);
    expect([gapIn(W.place), firstLine()]).toEqual(["[Add the place]", ", [Add the date]."]);
    expect(text()).toContain(W.written);
  });

  it("is finished by somebody, approved by an admin, and copied as it stands", async () => {
    await open();
    await press(W.write);
    await type(W.place, "Hexley");
    await type(W.date, "2027-02-03");
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await press(W.right);
    // Its capitals are only the look of it.
    expect([firstLine(), field(W.place).className.includes("uppercase")]).toEqual(["Hexley, 3 February 2027.", true]);
    // Nothing waits for the save: Approve makes sure of it first.
    await press(W.approve);
    expect(stored()).toMatchObject({ status: "approved", release: { place: "Hexley", date: "2027-02-03", unsure: [], approved: { by: "usr_admin" } } });
    expect(stored().release!.blocks[0]).toMatchObject({ agreed: { by: "usr_admin" } });
    expect(text()).toContain(W.approvedNote);
    await press(RELEASE_COPY_WORDS.open);
    const copy = () => document.querySelector<HTMLTextAreaElement>(`[aria-label="${RELEASE_COPY_WORDS.preview}"]`)!.value;
    expect(copy()).toMatch(/^Wrenfold Cycles Sends a Repair Van to 12 Villages\n\nHEXLEY, 3 February 2027\./);
    await press("HTML");
    expect(copy()).toMatch(/^<h1>/);
  });

  it("can be written by hand from the start", async () => {
    await open();
    await press(W.byHand);
    expect(text()).toContain(W.notSavedYet);
    expect(document.activeElement).toBe(field(W.headline));
    await type(W.headline, "A van\nfor the villages");
    await press(W.addQuote);
    expect(document.activeElement).toBe(field(W.said));
    await type(W.said, "We're coming.");
    await wait();
    expect(model).not.toHaveBeenCalled();
    expect(stored().release).toMatchObject({ version: 1, headline: "A van for the villages", blocks: [{ kind: "quote", words: "We're coming.", person: "", agreed: null }] });
    expect(text()).toContain(W.saved);
  });

  it("says so when the AI couldn't write it, or never answered, and changes nothing", async () => {
    await open();
    model.mockRejectedValue(new Error("down"));
    await press(W.write);
    expect(text()).toContain(W.notWritten);
    instead = () => Promise.reject(new TypeError("offline"));
    await press(W.write);
    expect(text()).toContain(W.noAnswer);
    expect(stored().release).toBeUndefined();
  });
});

describe("words changed where they are read", () => {
  const listed = (say: string) => [...document.querySelectorAll("li")].filter((l) => l.textContent!.includes(say)).length;
  const gone = async (label: string) => act(async () => void field(label).dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
  const paste = (label: string, words: string) =>
    act(async () => {
      const e = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => words } });
      getSelection()!.selectAllChildren(field(label));
      field(label).dispatchEvent(e);
    });

  it("reads as a copy of it does, and a quote keeps its own marks", async () => {
    seed(wrenfold());
    await open();
    expect(document.querySelectorAll("li input:not([type=checkbox]), li textarea")).toHaveLength(0);
    const line = () => field(W.said).parentElement!.textContent;
    expect([line(), field(W.person).parentElement!.textContent]).toEqual(["“People told us they'd stopped riding because a puncture meant a day out. So we're coming to them.”", "Ida Marsh, founder"]);
    const same = field(W.said);
    await type(W.said, '"We\'re coming."');
    expect([line(), field(W.said) === same]).toEqual(['"We\'re coming."', true]);
  });

  it("is set from right to left in Arabic, and so is the copy, but not its code", async () => {
    seed(wrenfold({ language: "ar" }));
    await open();
    expect([W.headline, W.opening, W.said, W.person, W.paragraph].map((label) => field(label).closest("[dir]")!.getAttribute("dir"))).toEqual(Array(5).fill("rtl"));
    await press(RELEASE_COPY_WORDS.open);
    const way = () => document.querySelector(`[aria-label="${RELEASE_COPY_WORDS.preview}"]`)!.getAttribute("dir");
    const text_ = way();
    await press("HTML");
    expect([text_, way()]).toEqual(["rtl", "ltr"]);
  });

  it("takes one space alone for nothing, and lets none of them into a copy", async () => {
    seed(wrenfold());
    await open();
    await type(W.place, " ");
    expect([gapIn(W.place), listed(RELEASE_MISSING_WORDS.place)]).toEqual(["[Add the place]", 1]);
    await type(W.place, "Hexley ");
    await press(RELEASE_COPY_WORDS.open);
    expect(document.querySelector<HTMLTextAreaElement>(`[aria-label="${RELEASE_COPY_WORDS.preview}"]`)!.value).toContain("HEXLEY, 3 February");
  });

  it("stops at what a release can hold, also while a keyboard puts a word together", async () => {
    seed(wrenfold());
    await open();
    await type(W.place, "x".repeat(80));
    await type(W.place, `${"x".repeat(80)}é`, { composing: true });
    // The word is still the keyboard's to finish, and the release goes on without it.
    expect([said(W.place).length, text().includes(W.noMore), text().includes(W.checks)]).toEqual([81, false, true]);
    await act(async () => field(W.place).focus());
    await gone(W.place);
    // What doesn't fit is taken back, and the caret stays at the end of the rest.
    expect([said(W.place), text().includes(W.noMore), caret()]).toEqual(["x".repeat(80), true, 80]);
    await wait();
    expect(stored().release!.place).toBe("x".repeat(80));
  });

  it("takes what is pasted as words alone, as many as there is room for, and says when some were left out", async () => {
    seed(wrenfold());
    await open();
    await paste(W.headline, "A van\r\nfor the villages");
    expect([said(W.headline), text().includes(W.noMore)]).toEqual(["A van for the villages", false]);
    await paste(W.opening, "One.\r\nTwo.");
    expect(said(W.opening)).toBe("One.\nTwo.");
    await paste(W.place, `${"y".repeat(79)}🚲 and more`);
    expect([said(W.place), text().includes(W.noMore)]).toEqual(["y".repeat(79), true]);
  });

  it("has a new line only where there can be one, lets go at Escape, and takes nothing dropped in it", async () => {
    seed(wrenfold());
    await open();
    await act(async () => field(W.headline).focus());
    expect(await key("Enter")).toBe(true);
    await act(async () => field(W.opening).focus());
    expect(await key("Enter")).toBe(false);
    // While a keyboard puts a word together, its keys are its own.
    await key("Escape", { isComposing: true });
    expect(document.activeElement).toBe(field(W.opening));
    await key("Escape");
    expect(document.activeElement).toBe(document.body);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    await act(async () => void field(W.opening).dispatchEvent(drop));
    expect(drop.defaultPrevented).toBe(true);
  });

  it("is empty once its words are gone, whatever the browser leaves in it", async () => {
    seed(wrenfold());
    await open();
    for (const label of [W.headline, W.opening]) {
      field(label).innerHTML = "<br>";
      await act(async () => void field(label).dispatchEvent(new InputEvent("input", { bubbles: true })));
      expect([field(label).childNodes.length, gapIn(label)]).toEqual([0, expect.stringMatching(/^\[/)]);
    }
  });

  it("is clicked into from the space beside its words, and a quote's tick is only its own", async () => {
    seed(wrenfold());
    await open();
    for (const label of [W.headline, W.opening, W.said, W.person, W.paragraph, W.about("Wrenfold Cycles")]) {
      await click(field(label).parentElement!);
      expect([keyboardOn(), caret()]).toEqual([label, said(label).length]);
    }
    await click(document.querySelector("li label span")!);
    expect(keyboardOn()).toBe(W.about("Wrenfold Cycles"));
  });

  it("has the caret on the line that was clicked beside, and lets words that are selected be", async () => {
    seed(wrenfold());
    await open();
    const words = field(W.opening);
    const stretch = (top: number, left: number, right: number) => ({ left, right, width: right - left, top, bottom: top + 18 });
    // Two stretches on the first line, a line with nothing on it, and one more.
    words.getClientRects = () => [stretch(0, 10, 90), stretch(0, 110, 200), stretch(24, 10, 10), stretch(48, 10, 90)] as unknown as DOMRectList;
    // jsdom has no places on a screen. This is what a browser says: the seventh letter is on the first line, and the twenty-first on the last.
    const near = vi.fn((_x: number, y: number): [Node, number] => [words.firstChild!, y < 20 ? 7 : 21]);
    const browsers = { caretPositionFromPoint: (x: number, y: number) => (([offsetNode, offset]) => ({ offsetNode, offset }))(near(x, y)), caretRangeFromPoint: (x: number, y: number) => (([startContainer, startOffset]) => ({ startContainer, startOffset }))(near(x, y)) };
    for (const [name, says] of Object.entries(browsers)) {
      Object.assign(document, { [name]: says });
      near.mockClear();
      await click(words.parentElement!, { clientX: 400, clientY: 20 });
      const first = caret();
      await click(words.parentElement!, { clientX: 2, clientY: 30 });
      await click(words.parentElement!, { clientX: 2, clientY: 90 });
      expect([first, caret(), near.mock.calls]).toEqual([7, 21, [[199, 17], [11, 17], [11, 65]]]);
      // It named a place outside the words, so the caret goes after them.
      near.mockReturnValueOnce([document.body, 0]);
      await click(words.parentElement!, { clientX: 400, clientY: 20 });
      expect(caret()).toBe(said(W.opening).length);
      await key("Escape");
      getSelection()!.setBaseAndExtent(words.firstChild!, 2, words.firstChild!, 9);
      await click(words.parentElement!, { clientX: 400, clientY: 20 });
      expect([document.activeElement, getSelection()!.toString()]).toEqual([document.body, said(W.opening).slice(2, 9)]);
      getSelection()!.removeAllRanges();
      Reflect.deleteProperty(document, name);
    }
  });

  it("keeps the caret where the words change when it isn't typing that changes them", async () => {
    seed(wrenfold({ opening: "A van stops in 12 villages." }));
    await open();
    await act(async () => field(W.opening).focus());
    await type(W.opening, "A red van stops in 12 villages.");
    await key("z", { metaKey: true });
    expect([said(W.opening), caret()]).toEqual(["A van stops in 12 villages.", 2]);
    await key("z", { metaKey: true, shiftKey: true });
    expect([said(W.opening), caret()]).toEqual(["A red van stops in 12 villages.", 6]);
    // One letter too many in the middle of a full field, and a new line that came without Enter.
    await type(W.place, `xxxx${"y".repeat(76)}`);
    await act(async () => field(W.place).focus());
    await type(W.place, `xxxxz${"y".repeat(76)}`);
    expect([said(W.place).length, caret()]).toEqual([80, 4]);
    await act(async () => field(W.headline).focus());
    await type(W.headline, "A van\nstops here");
    expect([said(W.headline), caret()]).toEqual(["A van stops here", 6]);
  });

  it("is named and explained part by part to somebody who listens to it", async () => {
    seed(wrenfold({ place: "", date: "", opening: "" }));
    await open();
    const explained = (label: string) => {
      const by = field(label).getAttribute("aria-describedby");
      return by && document.getElementById(by)!.textContent!.trim();
    };
    expect([W.headline, W.place, W.date, W.opening].map(explained)).toEqual([null, W.placeHint, W.dateHint, W.openingHint]);
    expect([W.headline, W.place, W.opening, W.paragraph].map((label) => field(label).getAttribute("aria-multiline"))).toEqual(["false", "false", "true", "true"]);
    expect([...document.querySelectorAll("ol > li > [role=group]")].map((part) => part.getAttribute("aria-label"))).toEqual([W.at(W.agreed, 1, 2), W.at(W.paragraph, 2, 2)]);
    await type(W.place, "Hexley");
    expect([W.place, W.opening].map(explained)).toEqual([null, W.openingHint]);
  });

  it("can't have a quote agreed to by nobody, or more parts than a release holds", async () => {
    const [quote] = wrenfold().blocks;
    seed(wrenfold({ blocks: Array.from({ length: 40 }, (_, i) => ({ ...quote!, id: `q${i}`, agreed: null, ...(i ? {} : { person: "" }) }) as never) }));
    await open();
    expect([...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].slice(0, 2).map((tick) => tick.disabled)).toEqual([true, false]);
    expect([W.addParagraph, W.addQuote].map((name) => [button(name)!.disabled, button(name)!.title])).toEqual(Array(2).fill([true, W.full]));
  });

  it("goes from a line of what is left to do to the very field, or to the tick", async () => {
    const [quote] = wrenfold().blocks;
    seed(wrenfold({ blocks: [{ ...quote!, person: "", agreed: null } as never, { ...quote!, id: "q2", agreed: null } as never] }));
    await open();
    await press(RELEASE_MISSING_WORDS.person);
    expect(document.activeElement).toBe(field(W.person));
    await type(W.opening, "A service costs [add the price].");
    await press(RELEASE_MISSING_WORDS.fill("[add the price]"));
    expect([keyboardOn(), caret()]).toEqual([W.opening, 32]);
    await press(RELEASE_MISSING_WORDS.agreed("Ida Marsh"));
    expect(document.activeElement).toBe(document.querySelectorAll('input[type="checkbox"]')[1]);
  });

  it("lists two of the same once each, and neither stays when its words are gone", async () => {
    const on = "[bike repair near you](https://wrenfold.example/van)";
    seed(wrenfold({ opening: `See ${on} or ${on}.` }));
    await open();
    expect(listed(RELEASE_CHECK_WORDS.link("bike repair near you"))).toBe(2);
    await type(W.opening, "See us.");
    expect(listed(RELEASE_CHECK_WORDS.link("bike repair near you"))).toBe(0);
  });

  it("stays as it was sent while the AI writes or an admin approves", async () => {
    let answer!: () => void;
    instead = (call) => (call === "POST release/write" ? new Promise((done) => (answer = () => done(Response.json({ error: "generation_failed" }, { status: 502 })))) : null);
    seed(wrenfold());
    await open();
    const can = () => [...["contenteditable", "aria-readonly"].map((is) => field(W.headline).getAttribute(is)), field(W.date).matches(":disabled"), button(W.addQuote)!.matches(":disabled")];
    expect(can()).toEqual(["plaintext-only", "false", false, false]);
    await type(W.headline, "Mine");
    await press(W.again);
    expect(can()).toEqual(["false", "true", true, true]);
    await undoKeyIn(W.headline);
    // Some browsers still paste into what can't be changed, and a word on its way from a keyboard, or a day from a calendar that was open, still arrives.
    await paste(W.headline, "Pasted ".repeat(50));
    await type(W.headline, "Typed");
    await type(W.date, "2027-03-01");
    expect([said(W.headline), said(W.date), text().includes(W.noMore), sent]).toEqual(["Mine", "2027-02-03", false, ["PUT release", "POST release/write"]]);
    const written = async () => (await act(async () => answer()), await wait(50));
    getSelection()!.removeAllRanges();
    await written();
    expect(can()).toEqual(["plaintext-only", "false", false, false]);
    // The field that got the keyboard meanwhile can be typed in: at its end, or where somebody clicked in it.
    expect([keyboardOn(), caret()]).toEqual([W.headline, 4]);
    await pressKey(W.again);
    await act(async () => field(W.headline).focus());
    getSelection()!.collapse(field(W.headline).firstChild, 2);
    await written();
    expect([keyboardOn(), caret()]).toEqual([W.headline, 2]);
  });
});

describe("words dragged with the mouse", () => {
  it("stay where they are, as some browsers take them out of where they came from", async () => {
    seed(wrenfold());
    await open();
    const drag = (kind: string) => {
      const e = new Event(kind, { bubbles: true, cancelable: true });
      field(W.opening).dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect([drag("dragstart"), drag("drop")]).toEqual([true, true]);
  });
});

describe("the keyboard, after a press", () => {
  const all = { unsure: ["12", "35"] };
  beforeEach(async () => {
    seed(wrenfold(all));
    await open();
  });

  it("goes on from what was pressed, or from what came in its place", async () => {
    await pressKey(W.down);
    expect(document.activeElement).toBe(document.getElementById("release-q1-up"));
    await pressKey(W.remove);
    expect(document.activeElement!.id).toBe(ids()[0]);
    await pressKey(W.right);
    expect([keyboardOn(), document.activeElement]).toEqual([W.right, button(W.right)]);
    await pressKey(W.right);
    expect(keyboardOn()).toBe(W.checks);
    await pressKey(W.approve);
    expect(document.activeElement).toBe(button(W.takeBack));
    await pressKey(W.takeBack);
    expect(document.activeElement).toBe(button(W.approve));
    await pressKey(W.again);
    expect([keyboardOn(), text().includes(W.written)]).toEqual([W.again, true]);
  });

  it("does a thing once on a double click, as the second one lands on what has come in its place", async () => {
    for (const name of [W.remove, W.right]) for (const detail of [1, 2]) await click(button(name)!, { detail });
    await wait();
    expect(stored().release).toMatchObject({ unsure: ["35"], blocks: [{ id: "w1" }] });
  });

  it("goes to the contact's first box, and back to its button", async () => {
    await pressKey(W.contactAdd);
    expect(document.activeElement).toBe(field(W.contactName));
    await pressKey(W.contactCancel);
    expect(document.activeElement).toBe(button(W.contactAdd));
    await pressKey(W.contactAdd);
    await type(W.contactName, "Nell Quill");
    await type(W.contactEmail, "press@wrenfold.example");
    await pressKey(W.contactSave);
    expect(document.activeElement).toBe(button(W.contactChange));
  });

  it("stays in the words while somebody uses the buttons beside them", async () => {
    await act(async () => field(W.said).focus());
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => void button(W.down)!.dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
  });

  it("goes to the release once a save that failed went through", async () => {
    instead = () => Response.json({ error: "down" }, { status: 500 });
    await type(W.headline, "Mine");
    await wait();
    expect(text()).toContain(W.notSaved);
    instead = null;
    await pressKey(W.tryAgain);
    expect([keyboardOn(), stored().release!.headline]).toEqual(["Press release", "Mine"]);
  });

  it("goes to the release once the AI has written a first one", async () => {
    seed();
    await reopen();
    await pressKey(W.write);
    expect([keyboardOn(), document.activeElement!.getAttribute("role")]).toEqual(["Press release", "group"]);
  });

  it("stays where somebody has gone meanwhile", async () => {
    let answer!: () => void;
    instead = (call) => (call === "POST release/approve" ? new Promise((done) => (answer = () => done(Response.json({ error: "down" }, { status: 502 })))) : null);
    await pressKey(W.approve);
    await act(async () => button(W.contactAdd)!.focus());
    await act(async () => answer());
    await wait(50);
    expect(document.activeElement).toBe(button(W.contactAdd));
  });
});

describe("changing one", () => {
  const ticked = () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked;

  it("saves what was typed once typing stops, and takes an approval off", async () => {
    seed(wrenfold({ approved: { by: "usr_admin", at: "2027-02-01T08:00:00.000Z" } }));
    await open();
    expect(text()).toContain(W.approvedNote);
    await type(W.headline, "Sho");
    await type(W.headline, "Shorter");
    expect([sent, text().includes(W.approvedNote)]).toEqual([[], false]);
    await wait();
    expect(sent).toEqual(["PUT release"]);
    expect(stored()).toMatchObject({ status: "generated", release: { version: 2, headline: "Shorter", approved: null } });
  });

  it("takes the tick off a quote whose words changed, and Undo brings both back", async () => {
    seed(wrenfold());
    await open();
    expect(ticked()).toBe(true);
    await type(W.said, "We're on our way.");
    await wait();
    expect([ticked(), stored().release!.blocks[0]]).toEqual([false, expect.objectContaining({ words: "We're on our way.", agreed: null })]);
    expect(text()).toContain(RELEASE_MISSING_WORDS.agreed("Ida Marsh"));
    await press(W.undo);
    await wait();
    expect([ticked(), stored().release!.blocks[0]]).toEqual([true, expect.objectContaining({ words: expect.stringContaining("People told us"), agreed: expect.objectContaining({ by: "usr_admin" }) })]);
  });

  it("keeps what people agreed to when the AI writes it again, and Undo brings the rest back", async () => {
    seed(wrenfold());
    await open();
    await press(W.again);
    expect(stored().release).toMatchObject({ version: 2, headline: ANSWER.headline, about: wrenfold().about });
    expect(stored().release!.blocks).toContainEqual(wrenfold().blocks[0]);
    await press(W.undo);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: wrenfold().headline });
  });

  it("says which skills the AI's words followed, and what couldn't be read for them", async () => {
    const skills = PieceSkillsSchema.parse({ used: [{ skillId: "skl_plain", version: 2, name: "Plain words" }] });
    instead = (call) => (call === "POST release/write" ? Response.json({ release: wrenfold({ version: 2, headline: "The AI's" }), warnings: ["ideas_unread"], skills }) : null);
    seed(wrenfold());
    await open();
    expect([text().includes("Plain words"), text().includes(W.ideasUnread)]).toEqual([false, false]);
    await press(W.again);
    expect([said(W.headline), text().includes("Plain words"), text().includes(W.ideasUnread)]).toEqual(["The AI's", true, true]);
  });

  it("has a number back on the list when Undo takes back that it's right", async () => {
    seed(wrenfold({ unsure: ["12"], approved: { by: "usr_admin", at: "2027-02-01T08:00:00.000Z" } }));
    await open();
    await press(W.right);
    await wait();
    expect([text().includes(RELEASE_CHECK_WORDS.number("in 12 villages")), stored().release!.unsure]).toEqual([false, []]);
    await press(W.undo);
    await wait();
    expect([text().includes(RELEASE_CHECK_WORDS.number("in 12 villages")), stored().release!.unsure]).toEqual([true, ["12"]]);
    // No word of it changed, so what an admin approved still stands.
    expect(stored().release!.approved).toMatchObject({ by: "usr_admin" });
  });

  it("has Ctrl or Cmd Z for its own words, and leaves the news and the contact to their own", async () => {
    seed(wrenfold());
    await open();
    await type(W.headline, "Sho");
    await type(W.headline, "Shorter");
    expect(await undoKeyIn(W.headline)).toBe(true);
    // One burst of typing is one step, and the next field's is another.
    expect(said(W.headline)).toBe(wrenfold().headline);
    await type(W.headline, "Shorter");
    await type(W.place, "Hexley Bridge");
    await undoKeyIn(W.place);
    expect([said(W.headline), said(W.place)]).toEqual(["Shorter", "Hexley"]);
    await type(W.news, "Other news");
    expect(await undoKeyIn(W.news)).toBe(false);
  });
});

describe("a press whose answer never came", () => {
  beforeEach(async () => {
    seed(wrenfold());
    await open();
  });

  it("is looked up: what the AI wrote is there, and Undo still has their own words", async () => {
    await type(W.headline, "Mine");
    lost = "POST release/write";
    await press(W.again);
    expect([said(W.headline), text().includes(W.newest), text().includes(W.noAnswer)]).toEqual([ANSWER.headline, true, false]);
    await press(W.undo);
    await wait();
    expect(stored().release).toMatchObject({ version: 4, headline: "Mine" });
  });

  it("can be looked up again while the AI is still writing, and says when nothing has come", async () => {
    instead = (call) => (call === "POST release/write" ? Promise.reject(new TypeError("offline")) : null);
    await press(W.again);
    expect(text()).toContain(W.noAnswer);
    await pressKey(W.lookAgain);
    expect([text().includes(W.notYet), keyboardOn()]).toEqual([true, W.lookAgain]);
    await saveRelease(member, at, { ...releaseWordsOf(wrenfold()), headline: "The AI's" }, 1, { company: "Wrenfold Cycles", language: "en" }, { unsure: [], approved: null }, db);
    await pressKey(W.lookAgain);
    expect([said(W.headline), text().includes(W.newest), keyboardOn()]).toEqual(["The AI's", true, "Press release"]);
  });

  it("says why when the release can't be looked at any more", async () => {
    instead = (call) => (call === "GET release" ? Response.json({ error: "not_found" }, { status: 404 }) : Promise.reject(new TypeError("offline")));
    await press(W.again);
    expect([text().includes(W.notYours), text().includes(W.noAnswer)]).toEqual([true, false]);
  });

  it("says an approval is there when it is, and that it isn't when it isn't", async () => {
    lost = "POST release/approve";
    await press(W.approve);
    expect([text().includes(W.approvedNote), text().includes(W.notApproved), text().includes(W.noAnswer)]).toEqual([true, false, false]);
    instead = (call) => (call === "POST release/approve" ? Promise.reject(new TypeError("offline")) : null);
    await press(W.takeBack);
    expect([text().includes(W.notApproved), Boolean(stored().release!.approved), button(W.takeBack)!.disabled]).toEqual([true, true, false]);
  });
});

describe("a press that another release came before", () => {
  const undoIsOff = () => button(W.undo)!.disabled;

  it("writes nothing over the one the AI wrote already, when only its answer was lost", async () => {
    await open();
    lost = "POST release/write";
    instead = (call) => (call === "GET release" ? Promise.reject(new TypeError("offline")) : null);
    await press(W.write);
    expect(text()).toContain(W.noAnswer);
    [lost, instead] = [null, null];
    await press(W.write);
    expect([said(W.headline), text().includes(W.already), undoIsOff(), button(W.keepMine)]).toEqual([ANSWER.headline, true, true, undefined]);
    await wait(5_000);
    expect([stored().release!.version, model.mock.calls.length, sent.includes("PUT release")]).toEqual([1, 1, false]);
  });

  it("shows somebody else's first one, and what was typed here stays in its box", async () => {
    await open();
    await keepReleaseNews(member, at, { news: "Ida's news.", base: 0 }, db);
    await byIda("Ida's", 0);
    await type(W.news, "My news.");
    nav.refresh.mockClear();
    await press(W.write);
    expect([said(W.headline), text().includes(W.already), undoIsOff(), nav.refresh.mock.calls.length]).toEqual(["Ida's", true, true, 1]);
    await open();
    expect([said(W.news), ContentPlanSchema.parse(db.raw(PATH, "plan_1")).scope.spark, model.mock.calls.length]).toEqual(["My news.", "Ida's news.", 0]);
  });

  it("shows the newest one when it was changed, and Undo has their own", async () => {
    seed(wrenfold());
    await open();
    await byIda("Ida's", 1);
    await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
    await press(W.again);
    expect([said(W.headline), text().includes(W.changedFirst), model.mock.calls.length]).toEqual(["Ida's", true, 0]);
    await press(W.undo);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: wrenfold().headline });
  });

  it.each([
    ["wasn't saved yet", W.useTheirs, W.tookTheirs, 0],
    ["was, and theirs went over it", W.again, W.changedFirst, 1],
  ])("has an About somebody typed first for Undo, when it %s", async (_when, pressed, says, base) => {
    const about = W.about("Wrenfold Cycles");
    await open();
    await press(W.byHand);
    await type(about, "We mend bikes in Hexley.");
    if (base) await wait();
    await byIda("Ida's", base);
    if (!base) await wait();
    expect([text().includes(W.changed), button(W.keepMine)]).toEqual([!base, undefined]);
    await press(pressed);
    expect([said(about), text().includes(says), model.mock.calls.length]).toEqual([wrenfold().about, true, 0]);
    await press(W.undo);
    expect(said(about)).toBe("We mend bikes in Hexley.");
  });

  it.each([
    [W.place, "Hexley", W.useTheirs],
    [W.place, "Hexley", W.again],
    [W.person, "Ida Marsh", W.useTheirs],
    [W.person, "Ida Marsh", W.again],
  ])("has for Undo what somebody typed first, also when it is no more than %s: %s, and then %s", async (label, typed, pressed) => {
    await open();
    await press(W.byHand);
    if (label === W.person) await press(W.addQuote);
    await type(label, typed);
    if (pressed === W.useTheirs) await byIda("Ida's", 0);
    await wait();
    await press(pressed);
    expect([said(W.headline), undoIsOff()]).toEqual([pressed === W.useTheirs ? "Ida's" : ANSWER.headline, false]);
    await press(W.undo);
    expect([said(W.headline), said(label)]).toEqual(["", typed]);
  });

  it("leaves an approval that came while the AI was writing, and says so", async () => {
    seed(wrenfold());
    await open();
    model.mockImplementation(async () => (await approveRelease(admin, at, { version: 1, approved: true }, {}, db), JSON.stringify(ANSWER)));
    await press(W.again);
    expect([said(W.headline), text().includes(W.approvedFirst), Boolean(button(W.takeBack))]).toEqual([wrenfold().headline, true, true]);
    expect(stored()).toMatchObject({ status: "approved", release: { version: 1, headline: wrenfold().headline, approved: { by: "usr_admin" } } });
  });

  it("can't approve one they haven't seen", async () => {
    seed(wrenfold());
    await open();
    await byIda("Ida's", 1);
    await press(W.approve);
    expect([said(W.headline), text().includes(W.newest), stored().release!.approved]).toEqual(["Ida's", true, null]);
    await press(W.approve);
    expect(stored().release).toMatchObject({ version: 2, headline: "Ida's", approved: { by: "usr_admin" } });
  });

  it("never lets a page with nothing written take the place of a release", async () => {
    await open();
    await press(W.byHand);
    await press(W.addParagraph);
    await byIda("Ida's", 0);
    await wait();
    expect([text().includes(W.changed), button(W.keepMine)]).toEqual([true, undefined]);
    await press(W.useTheirs);
    await wait(5_000);
    expect([said(W.headline), text().includes(W.already), undoIsOff(), stored().release!.version]).toEqual(["Ida's", true, true, 1]);
  });
});

describe("leaving", () => {
  const link = () => [...document.querySelectorAll("a")].find((a) => a.textContent === W.back)!;
  /** Whether they get to go. */
  const go = async () => {
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => void link().dispatchEvent(click));
    return !click.defaultPrevented;
  };
  const unload = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return !e.defaultPrevented;
  };

  it("asks first while the AI writes over their words, and never while it writes a first one", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    // What follows the link is the browser's, and there is none here.
    document.body.addEventListener("click", (e) => e.target === link() && confirm.mock.calls.length === 0 && e.preventDefault(), { once: true });
    let answer!: () => void;
    instead = (call) => (call === "POST release/write" ? new Promise((done) => (answer = () => done(Response.json({ error: "generation_failed" }, { status: 502 })))) : null);
    seed(wrenfold());
    await open();
    expect(unload()).toBe(true);
    await press(W.again);
    expect([await go(), unload(), confirm.mock.calls]).toEqual([false, false, [[W.leaveWriting]]]);
    await act(async () => answer());
    await wait(50);
    expect(unload()).toBe(true);
    seed();
    await reopen();
    await type(W.news, "My news.");
    await press(W.write);
    expect([unload(), confirm.mock.calls.length]).toEqual([true, 1]);
  });

  it("asks first while there is news nothing was written from yet, and one no is enough", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await open();
    expect(unload()).toBe(true);
    for (const nothingNew of [`${NEWS} `, " "]) {
      await type(W.news, nothingNew);
      expect(unload()).toBe(true);
    }
    await type(W.news, "My news.");
    expect([await go(), unload(), confirm.mock.calls]).toEqual([false, false, [[W.leaveNews]]]);
    await press(W.write);
    expect([said(W.news), unload()]).toEqual(["My news.", true]);
    // What the server has counts, also when the answer got lost.
    await type(W.news, "My other news.");
    lost = "POST release/write";
    await press(W.again);
    expect([text().includes(W.newest), unload()]).toEqual([true, true]);
    await type(W.news, "News I haven't used.");
    await byIda("Ida's", 2);
    await type(W.headline, "Mine");
    await wait();
    expect([text().includes(W.changed), await go(), confirm.mock.calls.length]).toEqual([true, false, 2]);
  });

  it("asks the same by Back, and before something without a link takes them elsewhere, such as ⌘K", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    vi.stubGlobal("scrollTo", vi.fn());
    const back = () => {
      history.pushState(null, "", "/before");
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
      return location.pathname === "/before";
    };
    history.replaceState(null, "", "/release");
    await open();
    await type(W.news, "My news.");
    expect([back(), mayLeave("/admin"), confirm.mock.calls]).toEqual([false, false, [[W.leaveNews], [W.leaveNews]]]);
    expect(said(W.news)).toBe("My news.");
    await press(W.write);
    expect([mayLeave("/admin"), back(), confirm.mock.calls.length]).toEqual([true, true, 2]);
  });

  it("asks before they sign out or go to another brand while a change is still on its way, as it can't arrive after that", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    seed(wrenfold());
    await open();
    expect(mayLeaveBrand()).toBe(true);
    await type(W.headline, "Mine");
    // To another page of this brand it still arrives.
    expect([mayLeave("/admin"), mayLeaveBrand(), confirm.mock.calls]).toEqual([true, false, [[W.leave]]]);
    await wait();
    expect([stored().release!.headline, mayLeaveBrand(), confirm.mock.calls.length]).toEqual(["Mine", true, 1]);
    // What no save ever takes is asked about there as well.
    await type(W.news, "My news.");
    expect([mayLeaveBrand(), confirm.mock.calls.at(-1)]).toEqual([false, [W.leaveNews]]);
  });

  it("asks about a press contact that was typed and never saved", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    seed(wrenfold());
    await open();
    await press(W.contactAdd);
    expect([unload(), mayLeave("/admin")]).toEqual([true, true]);
    await type(W.contactName, "Nell Quill");
    expect([unload(), mayLeave("/admin"), confirm.mock.calls]).toEqual([false, false, [[W.leaveContact]]]);
    await type(W.contactName, " ");
    expect([unload(), mayLeave("/admin")]).toEqual([true, true]);
    await type(W.contactName, "Nell Quill");
    await type(W.contactPhone, "01632 960145");
    await press(W.contactSave);
    expect([unload(), mayLeave("/admin")]).toEqual([true, true]);
    await press(W.contactChange);
    expect([unload(), mayLeave("/admin")]).toEqual([true, true]);
    await type(W.contactPhone, "01632 960146");
    expect(unload()).toBe(false);
    await press(W.contactCancel);
    expect([unload(), mayLeave("/admin"), confirm.mock.calls.length]).toEqual([true, true, 1]);
  });

  it("has the lists made again once it is approved, as no save did that", async () => {
    seed(wrenfold());
    await open();
    nav.refresh.mockClear();
    await press(W.approve);
    expect([sent, nav.refresh.mock.calls.length]).toEqual([["POST release/approve"], 1]);
  });
});

describe("two people at once", () => {
  beforeEach(async () => {
    seed(wrenfold());
    await open();
    await byIda("Ida's", 1);
    await type(W.headline, "Mine");
    await wait();
  });

  it("never write over each other: nothing is saved until one is chosen", async () => {
    expect(text()).toContain(W.changed);
    await type(W.headline, "Mine, longer");
    await wait(5_000);
    expect(stored().release).toMatchObject({ version: 2, headline: "Ida's" });
    await pressKey(W.keepMine);
    expect(keyboardOn()).toBe("Press release");
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: "Mine, longer" });
  });

  it("can go on from the other one, and Undo brings their own back", async () => {
    await press(W.useTheirs);
    expect([said(W.headline), text().includes(W.tookTheirs)]).toEqual(["Ida's", true]);
    await press(W.undo);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: "Mine" });
  });

  it("go back with Undo to what was typed here, and never to an empty page in place of theirs", async () => {
    seed();
    await reopen();
    await press(W.byHand);
    await type(W.headline, "Mine");
    await wait();
    await byIda("Ida's", 1);
    await type(W.headline, "");
    await wait();
    await press(W.useTheirs);
    expect([said(W.headline), text().includes(W.tookTheirs)]).toEqual(["Ida's", true]);
    await press(W.undo);
    await wait();
    expect([stored().release!.headline, button(W.undo)!.disabled]).toEqual(["Mine", true]);
    await press(W.redo);
    await wait();
    expect(stored().release).toMatchObject({ version: 4, headline: "Ida's", opening: wrenfold().opening });
  });

  it("never take an approval off that nobody here has seen", async () => {
    const [approved, isApproved] = [() => approveRelease(admin, at, { version: 1, approved: true }, {}, db), () => Boolean(button(W.takeBack))];
    for (const choose of [W.useTheirs, W.keepMine]) {
      seed(wrenfold());
      await reopen();
      await approved();
      await type(W.headline, "Mine");
      await wait(5_000);
      expect([text().includes(W.approvedWhile), text().includes(W.changed), stored().status, stored().release!.version]).toEqual([true, false, "approved", 1]);
      await press(choose);
      await wait();
      expect([isApproved(), said(W.headline), stored().status]).toEqual(choose === W.useTheirs ? [true, wrenfold().headline, "approved"] : [false, "Mine", "generated"]);
    }
    // So it is when somebody changed it first, and an admin approved that.
    seed(wrenfold());
    await reopen();
    await byIda("Ida's", 1);
    await approveRelease(admin, at, { version: 2, approved: true }, {}, db);
    await type(W.headline, "Mine");
    await wait();
    expect([text().includes(W.approvedWhile), text().includes(W.changed)]).toEqual([true, false]);
    // One they have seen goes with the next change, as the page says it does.
    seed(wrenfold());
    await reopen();
    await press(W.approve);
    await type(W.headline, "Mine");
    await wait();
    expect([isApproved(), stored().release!.version, text().includes(W.approvedWhile)]).toEqual([false, 2, false]);
  });

  it("nor with a press of Write, and never ask about one when no word changed", async () => {
    seed(wrenfold());
    await reopen();
    await approveRelease(admin, at, { version: 1, approved: true }, {}, db);
    model.mockClear();
    await press(W.again);
    expect([text().includes(W.approvedFirst), Boolean(button(W.takeBack)), model.mock.calls.length, stored().status]).toEqual([true, true, 0, "approved"]);
    seed(wrenfold({ unsure: ["12"] }));
    await reopen();
    await approveRelease(admin, at, { version: 1, approved: true }, {}, db);
    await press(W.right);
    await wait();
    expect([Boolean(button(W.takeBack)), text().includes(W.approvedWhile), stored().status, stored().release!.unsure]).toEqual([true, false, "approved", []]);
  });

  it("has the news theirs is about along with it, unless somebody typed here", async () => {
    await keepReleaseNews(member, at, { news: "Ida's news.", base: 2 }, db);
    nav.refresh.mockClear();
    await press(W.useTheirs);
    expect(nav.refresh).toHaveBeenCalledOnce();
    await open();
    expect([said(W.news), text().includes(W.tookTheirs)]).toEqual(["Ida's news.", true]);
    await type(W.news, "My news.");
    await keepReleaseNews(member, at, { news: "Ida's other news.", base: 2 }, db);
    await open();
    expect(said(W.news)).toBe("My news.");
  });

  it("goes on to the newest one, when there is another by the time they have chosen", async () => {
    await byIda("Ida's again", 2);
    await open();
    expect(said(W.headline)).toBe("Mine");
    await press(W.useTheirs);
    expect([said(W.headline), text().includes(W.newest)]).toEqual(["Ida's again", true]);
  });

  /** Ida Marsh has said no, and somebody else takes the tick off. */
  const saidNo = () => {
    const { version, ...now } = stored().release!;
    const words = releaseWordsOf({ version, ...now });
    return saveRelease(member, at, { ...words, blocks: words.blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: false } : b)) }, version, BRAND, { byPerson: true }, db);
  };
  const agreed = () => stored().release!.blocks.map((b) => b.kind === "quote" && Boolean(b.agreed))[0];

  it("never bring back a tick the other one took away: not Keep mine, and not Undo", async () => {
    for (const choose of [W.keepMine, W.useTheirs]) {
      seed(wrenfold());
      await reopen();
      await type(W.headline, "Mine");
      await saidNo();
      await wait();
      await press(choose);
      if (choose === W.useTheirs) await press(W.undo);
      await wait();
      expect([stored().release!.headline, agreed()]).toEqual(["Mine", false]);
      await press(W.undo);
      await wait();
      expect([stored().release!.headline, agreed()]).toEqual([wrenfold().headline, false]);
      expect(text()).toContain(RELEASE_MISSING_WORDS.agreed("Ida Marsh"));
    }
  });

  it("nor one that was given here and saved, and not with Redo either", async () => {
    const [quote, ...rest] = wrenfold().blocks;
    seed(wrenfold({ blocks: [{ ...quote!, agreed: null } as never, ...rest] }));
    await reopen();
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await type(W.headline, "Mine");
    await wait();
    expect([stored().release!.headline, agreed()]).toEqual(["Mine", true]);
    await saidNo();
    await press(W.undo);
    await wait();
    await press(W.keepMine);
    await wait();
    expect([stored().release!.headline, agreed()]).toEqual([wrenfold().headline, false]);
    await press(W.redo);
    await wait();
    expect([stored().release!.headline, agreed()]).toEqual(["Mine", false]);
  });

  it("nor one that was kept, when nobody here heard that it was", async () => {
    const [quote, ...rest] = wrenfold().blocks;
    seed(wrenfold({ blocks: [{ ...quote!, agreed: null } as never, ...rest] }));
    await reopen();
    lost = "PUT release";
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await wait();
    expect([text().includes(W.notSaved), agreed()]).toEqual([true, true]);
    lost = null;
    await saidNo();
    await type(W.headline, "Mine");
    await wait();
    await press(W.keepMine);
    await wait();
    expect([stored().release!.headline, agreed()]).toEqual(["Mine", false]);
  });
});

describe("an approval given or taken back elsewhere", () => {
  const isApproved = () => [Boolean(button(W.takeBack)), text().includes(W.approvedNote)];
  const byNell = (approved: boolean) => approveRelease({ ...admin, userId: "usr_nell" }, at, { version: stored().release!.version, approved }, {}, db);
  beforeEach(async () => {
    seed(wrenfold());
    await open();
  });

  it("is on the page once that is asked for again, and the next change goes over nothing", async () => {
    for (const approved of [true, false, true]) {
      await byNell(approved);
      await open();
      expect(isApproved()).toEqual([approved, approved]);
    }
    await type(W.headline, "Mine");
    await wait();
    expect([isApproved(), text().includes(W.approvedWhile), stored().release]).toEqual([[false, false], false, expect.objectContaining({ version: 2, headline: "Mine", approved: null })]);
  });

  it("is asked about when it comes while something here isn't saved yet", async () => {
    await type(W.headline, "Mine");
    await byNell(true);
    await open();
    expect([said(W.headline), isApproved()]).toEqual(["Mine", [false, false]]);
    await wait();
    expect([text().includes(W.approvedWhile), stored().release]).toEqual([true, expect.objectContaining({ version: 1, headline: wrenfold().headline, approved: expect.anything() })]);
  });

  it("never comes back with a page that is older than what was saved here", async () => {
    await byNell(true);
    const before = await ReleasePage({ params: Promise.resolve(at) });
    await act(async () => root.render(before));
    await type(W.headline, "Mine");
    await wait();
    await act(async () => root.render(await ReleasePage({ params: Promise.resolve(at) })));
    await act(async () => root.render({ ...before }));
    await press(W.undo);
    expect([said(W.headline), isApproved()]).toEqual([wrenfold().headline, [false, false]]);
  });

  it("ends what was said about the release before, as one given here does", async () => {
    await saveRelease({ ...admin, source: "agent" }, at, { ...releaseWordsOf(wrenfold()), headline: "Vizzy's" }, 1, BRAND, { unsure: [], approved: null }, db);
    await open();
    expect(text()).toContain(W.newest);
    await press(W.approve);
    expect([isApproved(), text().includes(W.newest)]).toEqual([[true, true], false]);
    instead = (call) => (call === "POST release/approve" ? Response.json({ error: "down" }, { status: 502 }) : null);
    await press(W.takeBack);
    expect(text()).toContain(W.notApproved);
    await byNell(false);
    await open();
    expect([isApproved(), text().includes(W.notApproved)]).toEqual([[false, false], false]);
  });
});

describe("a change Vizzy made in the chat beside the page", () => {
  /** Vizzy's save, and the page asked for again, as the chat does once its card comes. */
  const byVizzy = async (headline: string) => {
    const { version, approved } = stored().release!;
    const saved = await saveRelease({ ...admin, source: "agent" }, at, { ...releaseWordsOf(stored().release!), headline }, version, BRAND, { unsure: ["12"], approved }, db);
    expect(saved).toMatchObject({ ok: true });
    await open();
  };
  beforeEach(async () => {
    seed(wrenfold({ approved: { by: "usr_admin", at: "2027-02-01T08:00:00.000Z" } }));
    await open();
  });

  it("is on the page by itself, no longer approved, and Undo brings back the one before", async () => {
    await byVizzy("Vizzy's");
    expect([said(W.headline), text().includes(W.newest), text().includes(W.approvedNote)]).toEqual(["Vizzy's", true, false]);
    expect(text()).toContain(RELEASE_CHECK_WORDS.number("in 12 villages"));
    await press(W.undo);
    expect([said(W.headline), text().includes(W.newest)]).toEqual([wrenfold().headline, false]);
    await wait();
    expect(stored().release).toMatchObject({ version: 3, headline: wrenfold().headline, approved: null });
    // The same page again changes nothing.
    await open();
    expect([said(W.headline), sent]).toEqual([wrenfold().headline, ["PUT release"]]);
  });

  it("is there in place of a page with nothing written, and there is nothing for Undo to go back to", async () => {
    seed();
    await reopen();
    await saveRelease({ ...admin, source: "agent" }, at, releaseWordsOf(wrenfold()), 0, BRAND, { unsure: [], approved: null }, db);
    await open();
    expect([said(W.headline), text().includes(W.written), button(W.undo)!.disabled]).toEqual([wrenfold().headline, true, true]);
  });

  it("comes with the skills its words follow, and with what couldn't be read for them", async () => {
    const [node] = ContentPlanSchema.parse(db.raw(PATH, "plan_1")).graph.nodes;
    const skills = PieceSkillsSchema.parse({ used: [{ skillId: "skl_plain", version: 2, name: "Plain words" }] });
    db.seed(PATH, "plan_1", { ...db.raw(PATH, "plan_1"), graph: { nodes: [{ ...node!, skills, warnings: ["ideas_unread"] }], edges: [] } });
    await open();
    expect([text().includes("Plain words"), text().includes(W.ideasUnread)]).toEqual([true, true]);
  });

  it("never goes over words that aren't saved yet: the person chooses", async () => {
    await type(W.headline, "Mine");
    await byVizzy("Vizzy's");
    expect(said(W.headline)).toBe("Mine");
    await wait();
    expect(text()).toContain(W.changed);
    expect(stored().release).toMatchObject({ version: 2, headline: "Vizzy's" });
    await press(W.useTheirs);
    expect(said(W.headline)).toBe("Vizzy's");
  });

  it("waits while something they pressed is on its way", async () => {
    let answer!: () => void;
    instead = (call) => (call === "POST release/approve" ? new Promise((done) => (answer = () => done(Response.json({ error: "down" }, { status: 502 })))) : null);
    await type(W.headline, "Mine");
    await wait();
    await press(W.approve);
    await byVizzy("Vizzy's");
    expect(said(W.headline)).toBe("Mine");
    await act(async () => answer());
    await wait(50);
    expect([said(W.headline), text().includes(W.newest)]).toEqual(["Vizzy's", true]);
  });
});

describe("the press contact", () => {
  const contact = { name: "Nell Quill", email: "press@wrenfold.example", phone: "01632 960145" };
  const keep = () => db.seed("press_details", "prd_ten_wrenfold", { id: "prd_ten_wrenfold", tenantId: "ten_wrenfold", about: "", contact, updatedAt: "2027-02-01T09:00:00.000Z" });

  it("is an admin's to add and take out, and is never in the release", async () => {
    seed(wrenfold());
    await open();
    await press(W.contactAdd);
    await type(W.contactName, contact.name);
    await press(W.contactSave);
    expect(text()).toContain(W.contactNeeds);
    await type(W.contactEmail, "press@");
    await press(W.contactSave);
    expect(text()).toContain(W.contactEmailWrong);
    await type(W.contactEmail, contact.email);
    await press(W.contactSave);
    expect(db.raw("press_details", "prd_ten_wrenfold")).toMatchObject({ contact: { ...contact, phone: "" } });
    expect(text()).toContain("Nell Quill, press@wrenfold.example");
    expect(JSON.stringify(db.raw(PATH, "plan_1"))).not.toContain("Nell");
    nav.refresh.mockClear();
    await press(W.contactRemove);
    expect(db.raw("press_details", "prd_ten_wrenfold")).toMatchObject({ contact: null });
    expect(text()).toContain(W.contactNone);
    // Back would show this page as it was made, with them on it.
    expect(nav.refresh).toHaveBeenCalledOnce();
  });

  it("is who the page says it is, once that is asked for again: nobody, after somebody else took them out", async () => {
    keep();
    seed(wrenfold());
    await open();
    await press(W.contactChange);
    await type(W.contactName, "Nell Quill-Ashby");
    await savePressContact(admin, null, db);
    await open();
    expect(said(W.contactName)).toBe("Nell Quill-Ashby");
    await press(W.contactCancel);
    expect([text().includes("Nell"), text().includes(W.contactNone)]).toEqual([false, true]);
    await press(RELEASE_COPY_WORDS.open);
    expect(document.querySelector<HTMLTextAreaElement>("textarea[readonly]")!.value).not.toContain("Nell");
  });

  it.each([["an admin", admin], ["a member", member]])("is never changed in another brand, which they have gone to in another tab since, as %s there", async (_role, who) => {
    keep();
    seed(wrenfold());
    await open();
    as({ ...who, tenantId: "ten_other" });
    await press(W.contactRemove);
    expect(text()).toContain(W.contactNotYours);
    await press(W.contactChange);
    await type(W.contactName, "Nell Quill-Ashby");
    await press(W.contactSave);
    expect([text().includes(W.contactNotYours), said(W.contactName)]).toEqual([true, "Nell Quill-Ashby"]);
    expect([db.raw("press_details", "prd_ten_wrenfold"), db.raw("press_details", "prd_ten_other")]).toEqual([expect.objectContaining({ contact }), undefined]);
  });

  it("takes nothing more while it is being saved, and keeps what was typed when it couldn't be", async () => {
    let answer!: () => void;
    instead = () => new Promise((done) => (answer = () => done(Response.json({ error: "down" }, { status: 500 }))));
    seed(wrenfold());
    await open();
    await press(W.contactAdd);
    await type(W.contactName, contact.name);
    await type(W.contactPhone, contact.phone);
    await pressKey(W.contactSave);
    expect(field(W.contactPhone).matches(":disabled")).toBe(true);
    await act(async () => answer());
    await wait(50);
    expect([text().includes(W.contactNotSaved), said(W.contactName), field(W.contactPhone).matches(":disabled"), document.activeElement]).toEqual([true, contact.name, false, button(W.contactSave)]);
  });

  it("is a member's to see, as the approval is, and neither is theirs to give", async () => {
    keep();
    as(member);
    seed(wrenfold());
    await open();
    expect(text()).toContain("Nell Quill, press@wrenfold.example, 01632 960145");
    expect([W.contactChange, W.contactRemove, W.approve].map(button)).toEqual([undefined, undefined, undefined]);
    expect([text().includes(W.onlyAdmin), text().includes(W.contactAdmin)]).toEqual([true, true]);
  });

  it("can still be taken out once press releases are off, where a release can only be read", async () => {
    keep();
    seed(wrenfold());
    vi.stubEnv("PRESS_RELEASES_ENABLED", "false");
    await open();
    expect(text()).toContain(W.off);
    expect(document.querySelector("input, textarea")).toBeNull();
    await press(RELEASE_COPY_WORDS.open);
    expect(document.querySelector<HTMLTextAreaElement>("textarea")!.value).toMatch(/^Draft, not approved yet\n\nWrenfold[\s\S]*Nell Quill/);
    await press("Close");
    await pressKey(W.contactRemove);
    expect(db.raw("press_details", "prd_ten_wrenfold")).toMatchObject({ contact: null });
    // It says that it is done, where the keyboard is.
    expect([text().includes("Nell"), document.activeElement!.textContent, button(W.contactRemove)]).toEqual([false, W.contactNone, undefined]);
    await open();
    expect([text().includes(W.contactNone), document.activeElement!.textContent]).toEqual([true, W.contactNone]);
  });

  it("is not shown where nobody was ever named, and a release nobody wrote isn't said to be there to copy", async () => {
    vi.stubEnv("PRESS_RELEASES_ENABLED", "false");
    await open();
    expect([text().includes(W.offEmpty), text().includes(W.off), button(RELEASE_COPY_WORDS.open), text().includes(W.contactNone)]).toEqual([true, false, undefined, false]);
  });
});
