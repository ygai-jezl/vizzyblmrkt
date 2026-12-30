// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { SignupBrandRow, SignupLinkLists, SignupLinkRow } from "@/lib/signupLinks/types";
import { brandLine, linkLine, SIGNUP_LINKS_ERRORS, SIGNUP_LINKS_WORDS as W } from "@/lib/signupLinks/words";

// Settings › Sign-up links in the browser (Work task 81). Made up links and brands; the answers are
// the route's (src/lib/signupLinks/admin.ts).
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/account/signup-links" }));
const { SignupLinks } = await import("./SignupLinks");
const { AccountTabs } = await import("./AccountTabs");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = "2027-01-12T09:00:00.000Z";
const ADDRESS = "https://app.example.com/start/abcdefghijklmnopqrst234567abcdefghijklmn";
const FIVE: SignupLinkRow = { id: "sul_five", name: "First five founders", state: "open", used: 3, places: 5, ends: "2027-01-30T23:59:59.999Z", address: ADDRESS };
const FERN: SignupBrandRow = { id: "ten_fern", name: "Fern Lane Suppers", link: "First five founders", state: "open", madeAt: "2027-01-04T10:00:00.000Z", openedAt: NOW, stoppedAt: null };
const BIKES: SignupBrandRow = { id: "ten_bikes", name: "Tidewell Bike Repairs", link: "Harbour expo", state: "stopped", madeAt: "2027-01-06T10:00:00.000Z", openedAt: "2027-01-08T10:00:00.000Z", stoppedAt: "2027-01-09T10:00:00.000Z" };
const LISTS: SignupLinkLists = { links: [FIVE], brands: [FERN, BIKES], more: { links: false, brands: false }, now: NOW };
const NONE: SignupLinkLists = { ...LISTS, links: [], brands: [] };
/** Fern Lane Suppers, stopped a moment ago. */
const STOPPED: SignupLinkLists = { ...LISTS, brands: [{ ...FERN, state: "stopped", stoppedAt: NOW }, BIKES] };
const PEOPLE_LEFT = "Fern Lane Suppers is stopped, but not everyone could be signed out of it. A page they have open could go on for up to 5 days.";

const answer = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
/** What the next change answers, and the lists after it. */
let change: () => Response;
let after: () => Response;
let root: Root | null = null;
const text = () => document.body.textContent ?? "";
const buttons = () => [...document.querySelectorAll("button")].map((b) => b.textContent);
const button = (label: string, near?: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label && (!near || b.closest("li")?.textContent?.includes(near)));
const click = (label: string, near?: string) => act(async () => button(label, near)!.click());
const dialog = () => document.querySelector('[role="dialog"]');
const row = (id: string) => document.getElementById(id)!;
/** What a keyboard or a screen reader is on. */
const focused = () => document.activeElement;
const inDialog = (label: string) => act(async () => [...dialog()!.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
const sent = () => vi.mocked(fetch).mock.calls.flatMap(([, init]) => (init?.body ? [JSON.parse(String(init.body))] : []));
async function type(label: string, value: string) {
  const input = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))!.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function open(lists: SignupLinkLists = LISTS, everything = false) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(SignupLinks, { initial: lists, everything })));
}

/** Stop Fern Lane Suppers, which leaves somebody signed in. */
async function stopHalfDone(lists: () => Response = () => answer(200, STOPPED)) {
  await open();
  await click(W.stop);
  change = () => answer(200, { left: "people_left" });
  after = lists;
  await inDialog(W.stop);
  expect(row(FERN.id).textContent).toContain(PEOPLE_LEFT);
}

beforeEach(() => {
  change = () => answer(200, { left: null });
  after = () => answer(200, LISTS);
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? change() : after())));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Settings › Sign-up links", () => {
  it("shows each link and brand with its days, and only what can be done to it", async () => {
    await open({
      ...LISTS,
      links: [FIVE, { ...FIVE, id: "sul_full", name: "One friend", state: "full", used: 1, places: 1, address: null }, { ...FIVE, id: "sul_past", name: "New year", state: "ended", ends: "2026-12-31T23:59:59.999Z", address: null }],
      brands: [FERN, BIKES, { ...BIKES, id: "ten_quay", name: "Quayside Candles", link: null, state: "deleting" }, { ...FERN, id: "ten_gone", name: "ten_gone", link: null, state: "unread", madeAt: "", openedAt: null }],
    });
    expect(text()).toContain(W.intro);
    expect(text()).not.toContain(W.everything);
    expect([...document.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "First five foundersOpen3 of 5 places used. Ends 30 Jan.Copy linkEnd it",
      "One friendFull1 of 1 place used. Ends 30 Jan.",
      "New yearEnded3 of 5 places used. Ended 31 Dec 2026.",
      "Fern Lane SuppersMade 4 Jan. Last opened today. Link: First five founders.Stop",
      "Tidewell Bike RepairsMade 6 Jan. Stopped 9 Jan. Link: Harbour expo.Start again",
      "Quayside CandlesMade 6 Jan. Being deleted.",
      "ten_goneThis brand couldn't be read just now.",
    ]);
    // Read out with the name it is about.
    expect(button(W.stop, "Fern Lane")?.getAttribute("aria-label")).toBe("Stop: Fern Lane Suppers");
    expect(text()).not.toContain(W.newest);
  });

  it("says so under a list that leaves older ones out", async () => {
    await open({ ...LISTS, more: { links: false, brands: true } });
    const [links, brands] = [...document.querySelectorAll("section")].map((s) => s.textContent);
    expect([links!.includes(W.newest), brands!.includes(W.newest)]).toEqual([false, true]);
  });

  it("says there are none yet, and that a brand gets everything where plans are off", async () => {
    await open(NONE, true);
    for (const words of [W.noLinks, W.noBrands, W.everything]) expect(text()).toContain(words);
    expect(buttons()).toEqual([W.newLink]);
  });

  it("makes a link, starting from five places and thirty days", async () => {
    await open(NONE);
    await click(W.newLink);
    await type(W.name, "  First five founders ");
    change = () => answer(201, { id: FIVE.id });
    await click(W.make);
    expect(sent()).toEqual([{ action: "make", name: "First five founders", places: 5, days: 30 }]);
    // The form is gone and the link is there to copy, next for a keyboard too.
    expect(document.querySelector("form")).toBeNull();
    expect(button(W.copy)).toBeTruthy();
    expect(focused()).toBe(row(FIVE.id));
  });

  it("says a link was made when only the list couldn't be loaded after", async () => {
    await open(NONE);
    await click(W.newLink);
    await type(W.name, "Friends");
    change = () => answer(201, { id: FIVE.id });
    after = () => answer(500);
    await click(W.make);
    expect(document.querySelector("form")).toBeNull();
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.not_shown);
  });

  it("makes one link however often it is pressed", async () => {
    let made!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? new Promise<Response>((r) => (made = r)) : Promise.resolve(after()))));
    await open(NONE);
    await click(W.newLink);
    await type(W.name, "Friends");
    await click(W.make);
    await click(W.making);
    await act(async () => made(answer(201, { id: FIVE.id })));
    expect(sent()).toHaveLength(1);
  });

  it("keeps what they typed when a link can't be made, and says why", async () => {
    await open();
    await click(W.newLink);
    await type(W.name, "Friends");
    await type(W.places, "99");
    change = () => answer(400, { error: "invalid_input" });
    // A browser would stop this itself; the route does too.
    await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(text()).toContain(SIGNUP_LINKS_ERRORS.invalid_input);
    expect(document.querySelector<HTMLInputElement>("form input")?.value).toBe("Friends");
    await click(W.cancel);
    expect(text()).not.toContain(SIGNUP_LINKS_ERRORS.invalid_input);
    expect(document.querySelector("form")).toBeNull();
  });

  it("copies a link, or shows it where the browser won't", async () => {
    const writeText = vi.fn(async (_: string) => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await open();
    await click(W.copy);
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    // The label is all a screen reader hears of a button, so it changes too.
    expect(button(W.copied)?.getAttribute("aria-label")).toBe(`${W.copied}: ${FIVE.name}`);
    writeText.mockRejectedValue(new Error("NotAllowedError"));
    await click(W.copied);
    expect(text()).toContain(W.copyFailed);
    expect(button(W.copied)).toBeUndefined();
    const shown = () => document.querySelector<HTMLInputElement>("input[readonly]");
    expect(shown()?.value).toBe(ADDRESS);
    // Read out with its label, and ready to copy. The same again when it is pressed again.
    expect(focused()).toBe(shown());
    button(W.copy)!.focus();
    await click(W.copy);
    expect(focused()).toBe(shown());
    // Once it does copy, there is nothing left to copy by hand.
    writeText.mockResolvedValue(undefined);
    await click(W.copy);
    expect(button(W.copied)).toBeTruthy();
    expect(text()).not.toContain(W.copyFailed);
    expect(shown()).toBeNull();
  });

  it("gives New link the focus back when the form is put away", async () => {
    await open();
    await click(W.newLink);
    expect(focused()).toBe(document.querySelector("form input"));
    await click(W.cancel);
    expect(focused()).toBe(button(W.newLink));
  });

  it("asks before it ends a link, and Cancel changes nothing", async () => {
    await open();
    await click(W.end);
    expect(dialog()?.textContent).toContain("End First five founders? Nobody else can make a brand with it.");
    // Read out as it comes up, and its answers are next.
    expect(focused()).toBe(dialog());
    expect(document.getElementById(dialog()!.getAttribute("aria-describedby")!)?.textContent).toBe(W.endConfirm.replace("{name}", FIVE.name));
    await inDialog(W.cancel);
    expect(dialog()).toBeNull();
    expect(focused()).toBe(row(FIVE.id));
    expect(fetch).not.toHaveBeenCalled();
    await click(W.end);
    await act(async () => void dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()).toBeNull();
    await click(W.end);
    after = () => answer(200, { ...LISTS, links: [{ ...FIVE, state: "ended", ends: NOW, address: null }] });
    await inDialog(W.end);
    expect(sent()).toEqual([{ action: "end", linkId: "sul_five" }]);
    expect(text()).toContain("3 of 5 places used. Ended today.");
    expect(dialog()).toBeNull();
  });

  it("asks before it stops a brand, then offers to start it again", async () => {
    await open();
    await click(W.stop);
    expect(dialog()?.textContent).toContain("Stop Fern Lane Suppers? Nobody can open it");
    after = () => answer(200, { ...LISTS, brands: [{ ...FERN, state: "stopped", stoppedAt: NOW }, BIKES] });
    await inDialog(W.stop);
    expect(sent()).toEqual([{ action: "stop", brandId: "ten_fern" }]);
    // The row says how it stands now, and is what a screen reader reads next.
    expect(focused()).toBe(row(FERN.id));
    expect(focused()?.textContent).toContain("Made 4 Jan. Stopped today.");
    expect(button(W.start, "Fern Lane")).toBeTruthy();
  });

  it("says who is left when a stop couldn't sign everyone out, and Try again finishes it", async () => {
    await stopHalfDone();
    // Beside the brand it is about, and read out, with Try again next.
    expect(row(FERN.id).contains(focused())).toBe(true);
    expect(focused()?.textContent).toBe(`${PEOPLE_LEFT}${W.tryAgain}`);
    let done!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? new Promise<Response>((r) => (done = r)) : Promise.resolve(after()))));
    await click(W.tryAgain);
    // It takes a few seconds: it says so there, and keeps the focus.
    expect(row(FERN.id).contains(focused())).toBe(true);
    expect(focused()?.textContent).toContain(W.stopping);
    await act(async () => done(answer(200, { left: null })));
    expect(sent()).toEqual([{ action: "stop", brandId: "ten_fern" }]);
    expect(text()).not.toContain("not everyone");
    expect(button(W.tryAgain)).toBeUndefined();
    expect(focused()).toBe(row(FERN.id));
  });

  it.each([
    ["its server's clock is off", () => answer(503, { error: "failed" }), SIGNUP_LINKS_ERRORS.failed],
    ["their own session is over", () => answer(401, { error: "unauthorized" }), SIGNUP_LINKS_ERRORS.failed],
    ["no answer comes", () => new Response("<html>", { status: 504 }), SIGNUP_LINKS_ERRORS.no_answer],
  ])("keeps it, and says the try didn't work, when Try again fails: %s", async (_, refusal, words) => {
    await stopHalfDone();
    change = refusal;
    await click(W.tryAgain);
    expect(row(FERN.id).contains(focused())).toBe(true);
    expect(focused()?.textContent).toBe(`${PEOPLE_LEFT}${W.tryAgain}${words}`);
    // The next one gets through.
    change = () => answer(200, { left: null });
    await click(W.tryAgain);
    expect(row(FERN.id).textContent).toBe("Fern Lane SuppersMade 4 Jan. Stopped today. Link: First five founders.Start again");
  });

  it("keeps it when starting the brand again fails: it is still stopped, with somebody in it", async () => {
    await stopHalfDone();
    change = () => answer(503, { error: "not_started" });
    await click(W.start, "Fern Lane");
    await inDialog(W.start);
    expect(focused()?.textContent).toBe(`${PEOPLE_LEFT}${W.tryAgain}Fern Lane Suppers couldn't be started. It is still stopped and nothing was sent. Press Start again in a few minutes.`);
  });

  it("keeps it while the list can't be loaded, which still shows the brand as open", async () => {
    await stopHalfDone(() => answer(500));
    change = () => answer(200, { left: null });
    await click(W.end);
    await inDialog(W.end);
    expect(row(FERN.id).textContent).toContain(PEOPLE_LEFT);
    after = () => answer(200, STOPPED);
    await click(W.end);
    await inDialog(W.end);
    expect(row(FERN.id).textContent).toContain("Stopped today.");
    expect(row(FERN.id).textContent).toContain(PEOPLE_LEFT);
    // A brand whose record can't be read just now is no brand that is open.
    after = () => answer(200, { ...LISTS, brands: [{ ...FERN, state: "unread" }, BIKES] });
    await click(W.end);
    await inDialog(W.end);
    expect(row(FERN.id).textContent).toContain(PEOPLE_LEFT);
    // The Stop that finishes it takes it away, also with no list after it.
    after = () => answer(500);
    await click(W.tryAgain);
    expect(text()).not.toContain(PEOPLE_LEFT);
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.not_shown);
  });

  it("says only that the press didn't work when it was refused and somebody else has stopped the brand", async () => {
    await open();
    await click(W.stop);
    change = () => answer(503, { error: "failed" });
    after = () => answer(200, STOPPED);
    await inDialog(W.stop);
    expect(row(FERN.id).textContent).toContain("Stopped today.");
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.failed);
  });

  it("offers nothing to finish for a brand that is being deleted, gone, or open again by the time it answers", async () => {
    for (const brands of [[{ ...FERN, state: "deleting" as const }, BIKES], [BIKES], [FERN, BIKES]]) {
      await open();
      await click(W.stop);
      change = () => answer(200, { left: "people_left" });
      after = () => answer(200, { ...LISTS, brands });
      await inDialog(W.stop);
      expect(text()).not.toContain("not everyone");
      expect(button(W.tryAgain)).toBeUndefined();
      // The row says how it stands, where there still is one.
      if (brands.length > 1) expect(focused()).toBe(row(FERN.id));
      await act(async () => root!.unmount());
      document.body.innerHTML = "";
    }
  });

  it("keeps an unfinished stop with its brand whatever else is pressed, until it is started again", async () => {
    await stopHalfDone();
    change = () => answer(200, { left: null });
    await click(W.end);
    await inDialog(W.end);
    await click(W.newLink);
    await type(W.name, "Friends");
    change = () => answer(201, { id: FIVE.id });
    await click(W.make);
    await click(W.start, "Tidewell");
    await inDialog(W.cancel);
    expect(row(FERN.id).textContent).toContain("not everyone could be signed out of it.");
    expect(button(W.tryAgain, "Fern Lane")).toBeTruthy();
    // Gone once it is open, whether or not the list could be loaded to show it.
    change = () => answer(200, { left: null });
    after = () => answer(500);
    await click(W.start, "Fern Lane");
    await inDialog(W.start);
    expect(text()).not.toContain("not everyone");
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.not_shown);
  });

  it("forgets it once somebody else has started the brand again: Try again would close it without asking", async () => {
    await stopHalfDone();
    change = () => answer(200, { left: null });
    after = () => answer(200, LISTS);
    await click(W.end);
    await inDialog(W.end);
    expect(text()).not.toContain("not everyone");
    expect(button(W.tryAgain)).toBeUndefined();
  });

  it("does one thing at a time: nothing else can be pressed, or put away, while a change is under way", async () => {
    let done!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? new Promise<Response>((r) => (done = r)) : Promise.resolve(after()))));
    await open();
    await click(W.stop);
    await inDialog(W.stop);
    expect([...document.querySelectorAll("button")].filter((b) => !b.disabled).map((b) => b.textContent)).toEqual([W.copy]);
    await inDialog(W.stopping);
    await act(async () => void dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()?.textContent).toContain(W.stopping);
    await act(async () => done(answer(200, { left: "people_left" })));
    expect(sent()).toEqual([{ action: "stop", brandId: "ten_fern" }]);
    expect(dialog()).toBeNull();
  });

  it("nor can Try again, on one brand while another is being changed", async () => {
    await stopHalfDone();
    let done!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => (init?.method === "POST" ? new Promise<Response>((r) => (done = r)) : Promise.resolve(after()))));
    await click(W.start, "Tidewell");
    await inDialog(W.start);
    expect(button(W.tryAgain, "Fern Lane")?.disabled).toBe(true);
    await act(async () => done(answer(200, { left: null })));
    expect(button(W.tryAgain, "Fern Lane")?.disabled).toBe(false);
  });

  it("starts a brand again, and says when its pages follow later, with nothing to press", async () => {
    await open();
    await click(W.start);
    expect(dialog()?.textContent).toContain("Start Tidewell Bike Repairs again?");
    change = () => answer(200, { left: "pages_not_back" });
    after = () => answer(200, { ...LISTS, brands: [FERN, { ...BIKES, state: "open", stoppedAt: null }] });
    await inDialog(W.start);
    expect(sent()).toEqual([{ action: "start", brandId: "ten_bikes" }]);
    expect(text()).toContain("Tidewell Bike Repairs is open again, but its pages aren't back at its own address yet.");
    expect(button(W.tryAgain)).toBeUndefined();
  });

  it.each([
    ["a brand that couldn't be started", () => answer(503, { error: "not_started" }), "Tidewell Bike Repairs couldn't be started. It is still stopped and nothing was sent. Press Start again in a few minutes."],
    ["one that is being deleted", () => answer(409, { error: "deleting" }), SIGNUP_LINKS_ERRORS.deleting],
    ["a server that broke", () => new Response("<html>", { status: 500 }), SIGNUP_LINKS_ERRORS.no_answer],
    ["no connection", () => { throw new TypeError("offline"); }, SIGNUP_LINKS_ERRORS.no_answer],
    ["a word it doesn't know", () => answer(400, { error: "toString" }), SIGNUP_LINKS_ERRORS.failed],
  ])("says what happened with %s, and never that it worked", async (_, refusal, words) => {
    await open();
    await click(W.start);
    change = refusal;
    await inDialog(W.start);
    expect(dialog()).toBeNull();
    // Beside the brand, and read out.
    expect(row(BIKES.id).contains(focused())).toBe(true);
    expect(focused()?.textContent).toBe(words);
    expect(button(W.start, "Tidewell")).toBeTruthy();
    // Asking something else puts it away.
    await click(W.stop);
    expect(text()).not.toContain(words);
  });

  it("shows how it stands when the answer was lost on the way", async () => {
    await open();
    // Nothing says it stopped: the brand is still open.
    await click(W.stop);
    change = () => { throw new TypeError("connection reset"); };
    await inDialog(W.stop);
    expect(row(FERN.id).textContent).toContain("Last opened today.");
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.no_answer);
    // It did stop. Whether everyone is out of it nobody said, so it says that, and Try again asks.
    await click(W.stop);
    after = () => answer(200, STOPPED);
    await inDialog(W.stop);
    expect(row(FERN.id).textContent).toContain("Stopped today.");
    expect(focused()?.textContent).toBe(`Fern Lane Suppers is stopped, but we got no answer, so somebody may still be signed in to it. A page they have open could go on for up to 5 days.${W.tryAgain}`);
    change = () => answer(200, { left: null });
    await click(W.tryAgain);
    expect(sent().at(-1)).toEqual({ action: "stop", brandId: "ten_fern" });
    expect(focused()).toBe(row(FERN.id));
    expect(button(W.tryAgain)).toBeUndefined();
    // A link that may have been made is there to see before anybody makes another.
    change = () => { throw new TypeError("connection reset"); };
    await click(W.newLink);
    await type(W.name, "Friends");
    after = () => answer(200, { ...LISTS, links: [{ ...FIVE, id: "sul_new", name: "Friends" }, FIVE] });
    await click(W.make);
    expect(row("sul_new").textContent).toContain("Friends");
    expect(document.querySelector<HTMLInputElement>("form input")?.value).toBe("Friends");
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.no_answer);
  });

  it("says so at the top about one that has gone meanwhile", async () => {
    await open();
    await click(W.start);
    change = () => answer(404, { error: "not_found" });
    after = () => answer(200, { ...LISTS, brands: [FERN] });
    await inDialog(W.start);
    expect(document.getElementById(BIKES.id)).toBeNull();
    expect(focused()?.textContent).toBe(SIGNUP_LINKS_ERRORS.not_found);
  });

  it("says a name as it is, whatever is in it", async () => {
    await open({ ...LISTS, brands: [{ ...FERN, name: "Fern $& Co" }] });
    await click(W.stop);
    expect(dialog()?.textContent).toContain("Stop Fern $& Co? Nobody can open it");
  });

  it("says a change was made when only the list couldn't be loaded after", async () => {
    await open();
    await click(W.stop);
    after = () => answer(500);
    await inDialog(W.stop);
    expect(text()).toContain(SIGNUP_LINKS_ERRORS.not_shown);
  });
});

describe("its tab", () => {
  const strip = (props: Parameters<typeof AccountTabs>[0]) => renderToStaticMarkup(AccountTabs(props));

  it("is the last one on both tab strips, and only when the server says so", () => {
    for (const phase3 of ["true", "false"]) {
      vi.stubEnv("NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", phase3);
      expect(strip({ loops: true, pageReports: true, signupLinks: true })).toMatch(/Page reports<\/a><a [^>]*href="\/admin\/account\/signup-links"[^>]*>Sign-up links<\/a><\/div>$/);
      expect(strip({ loops: true, pageReports: true })).not.toContain("Sign-up links");
    }
  });
});

describe("the words", () => {
  it("say a day by its name, with the year once it is another one", () => {
    expect(linkLine({ ...FIVE, ends: "2027-01-12T23:59:59.999Z" }, NOW)).toBe("3 of 5 places used. Ends today.");
    expect(linkLine({ ...FIVE, state: "ended", ends: "2026-01-12T09:00:00.000Z" }, NOW)).toBe("3 of 5 places used. Ended 12 Jan 2026.");
    // Its last day is one by UTC, wherever this is read.
    for (const zone of ["America/Los_Angeles", "Asia/Tokyo"]) {
      vi.stubEnv("TZ", zone);
      for (const at of ["00:30", "23:30"]) expect(linkLine({ ...FIVE, ends: `2027-01-30T${at}:00.000Z` }, NOW), `${at} in ${zone}`).toContain("Ends 30 Jan.");
    }
    // Somebody marked it stopped by hand, or it was never opened.
    expect(brandLine({ ...BIKES, stoppedAt: null }, NOW)).toBe("Made 6 Jan. Stopped. Link: Harbour expo.");
    expect(brandLine({ ...FERN, openedAt: null, link: null }, NOW)).toBe("Made 4 Jan.");
  });

  it("keep the house rules", () => {
    const said = Object.values(W).flatMap((w): string[] => (typeof w === "string" ? [w] : Object.values(w)));
    for (const words of [...said, ...Object.values(SIGNUP_LINKS_ERRORS), linkLine(FIVE, NOW), brandLine(BIKES, NOW)]) {
      expect(dashesIn(words), words).toEqual([]);
      expect(aiTellsIn(words), words).toEqual([]);
    }
  });
});
