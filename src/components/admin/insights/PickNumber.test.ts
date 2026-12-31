// @vitest-environment jsdom
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultOption, ResultOptions } from "@/lib/results/options";
import type { AccountActions } from "@/lib/results/siteActions";
import { RESULT_WORDS as W } from "@/lib/results/words";

/** What do you want more of?, clicked through: what can be picked, what each came to, and what each refusal says. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));

const { PickNumber } = await import("./PickNumber");

const SIGNUPS: ResultOption = { number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow" };
const PAYMENTS: ResultOption = { number: { kind: "payments", connectionId: "dcn_stripe" }, name: "Payments taken", source: "Stripe" };
const action = (event: string, name: string, connectionId = "pcn_club", source = "Kiln Club"): ResultOption => ({ number: { kind: "event", connectionId, event }, name, source });
const BOOKED = action("workshop.booked", "Workshop bookings");
const JOINED = action("member.joined", "member.joined");
const NONE: ResultOptions = { signups: SIGNUPS, payments: { state: "not_connected", could: [{ tool: "Stripe", href: "/connect/stripe" }] }, site: null, app: { state: "no_product", href: "/admin/products" } };
const ALL: ResultOptions = { signups: SIGNUPS, payments: { state: "ready", tool: "Stripe", options: [PAYMENTS] }, site: null, app: { state: "ready", options: [BOOKED, JOINED] } };
const SANDBOX: ResultOption = { ...PAYMENTS, number: { kind: "payments", connectionId: "dcn_sandbox" }, source: "Stripe for Kiln sandbox" };
const REAL: ResultOption = { ...PAYMENTS, source: "Stripe for Harbour Kiln Pottery" };
/** The same tool connected twice. */
const TWO: ResultOptions = { signups: SIGNUPS, payments: { state: "ready", tool: "Stripe", options: [SANDBOX, REAL] }, site: null, app: null };
const GA = "Google Analytics 4";
const SHOP = { connectionId: "dcn_shop", source: GA };
/** Whose site is seen, before anybody asks what it marks. */
const SITE: ResultOptions = { ...ALL, site: { state: "ready", tool: GA, accounts: [SHOP] } };
/** What an account marks, with what each came to last week. */
const marks = (account: { connectionId: string; source: string }, ...actions: Array<[action: string, name: string, said: string]>): AccountActions => ({
  ...account,
  actions: actions.map(([name, label, was]) => ({ number: { kind: "action", connectionId: account.connectionId, action: name }, name: label, source: account.source, said: was })),
});
const ORDERS = marks(SHOP, ["order_placed", "Order placed", "14 last week"], ["purchase", "Purchase", "0 last week"]);

let root: Root;
let host: HTMLDivElement;
let asked: string[];
let sent: unknown[];
/** What the server says of last week, by key, and of a save. */
let said: Record<string, (init?: RequestInit) => Response | Promise<Response>>;
let saved: () => Response | Promise<Response>;
/** What it says the site marks. */
let siteList: (init?: RequestInit) => Response | Promise<Response>;

const rows = () => [...host.querySelectorAll("label")].map((l) => ({ words: [...l.querySelectorAll("span span")].map((s) => s.textContent), radio: l.querySelector("input")!, beside: l.parentElement! }));
const row = (name: string) => rows().find((r) => r.words[0] === name)!;
const links = () => [...host.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
const use = () => [...host.querySelectorAll("button")].find((b) => b.textContent === W.use) ?? null;
const choose = (name: string) => act(async () => row(name).radio.click());
const chooseAction = (value: string) =>
  act(async () => {
    const select = host.querySelector("select")!;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
const press = () => act(async () => use()!.click());
const alert = () => host.querySelector("[role=alert]")?.textContent ?? null;
const mount = (options: ResultOptions, over: Partial<ComponentProps<typeof PickNumber>> = {}, children?: ReactNode) =>
  act(async () => root.render(createElement(PickNumber, { options, picked: null, signupsLastWeek: "6 last week", isAdmin: true, ...over }, children)));

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  asked = [];
  sent = [];
  said = {};
  saved = () => Response.json({});
  siteList = () => Response.json({ accounts: [ORDERS] });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        sent.push([url, JSON.parse(String(init.body))]);
        return saved();
      }
      const query = new URL(url, "http://localhost").searchParams;
      if (query.get("actions") === "1") {
        asked.push("the site");
        return siteList(init);
      }
      const key = query.get("number")!;
      asked.push(key);
      return said[key]!(init);
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("what there is to pick", () => {
  it("is sign-ups, and what the others need before they can be counted", async () => {
    await mount(NONE);
    expect(host.querySelector("legend")!.textContent).toBe(W.pickTitle);
    expect(rows().map((r) => [...r.words, r.radio.disabled])).toEqual([
      ["Waitlist sign-ups", "Counted by YouGrow", false],
      ["Payments taken", "From Stripe", true],
      ["Something in your app", "Such as a booking or a first order", true],
    ]);
    expect(links()).toEqual([["Connect", "/connect/stripe"], ["Connect", "/admin/products"]]);
    expect(row("Waitlist sign-ups").beside.textContent).toContain("6 last week");
    // Nothing is picked for them.
    expect([rows().some((r) => r.radio.checked), use()!.disabled]).toEqual([false, true]);
  });

  it.each<[string, ResultOptions, string, string, Array<[string, string]>]>([
    ["a tool that isn't shared", { ...NONE, payments: { state: "not_shared", tool: "Stripe", href: "/s" }, app: null }, "Payments taken", "Stripe isn't shared with your team and Vizzy yet", [["Share it", "/s"]]],
    ["a tool that isn't working", { ...NONE, payments: { state: "failed", tool: "Stripe", href: "/s" }, app: null }, "Payments taken", "Stripe isn't working just now", [["Fix it", "/s"]]],
    ["several tools to choose from", { ...NONE, payments: { state: "not_connected", could: [{ tool: "Stripe", href: "/s" }, { tool: "Till", href: "/t" }] }, app: null }, "Payments taken", "From Stripe or Till", [["Connect Stripe", "/s"], ["Connect Till", "/t"]]],
    ["tools that couldn't be looked up", { ...NONE, payments: { state: "unread" }, app: null }, "Payments taken", W.notChecked, []],
    ["an app that has named no actions", { ...NONE, payments: null, app: { state: "no_events", product: "Kiln Club", href: "/k" } }, "Something in your app", "Kiln Club is connected, but hasn't named any actions yet", [["Set it up", "/k"]]],
    ["an app that couldn't be looked up", { ...NONE, payments: null, app: { state: "unread" } }, "Something in your app", W.notChecked, []],
    ["a tool for their site that isn't connected", { ...NONE, payments: null, site: { state: "not_connected", could: [{ tool: GA, href: "/g" }] }, app: null }, W.site, "Such as a booking or an order, from Google Analytics 4", [["Connect", "/g"]]],
    ["a tool for their site that isn't shared", { ...NONE, payments: null, site: { state: "not_shared", tool: GA, href: "/g" }, app: null }, W.site, "Google Analytics 4 isn't shared with your team and Vizzy yet", [["Share it", "/g"]]],
    ["a tool for their site that couldn't be looked up", { ...NONE, payments: null, site: { state: "unread" }, app: null }, W.site, W.notChecked, []],
  ])("says so for %s", async (_name, options, name, hint, to) => {
    await mount(options);
    expect(row(name).words).toEqual([name, hint]);
    expect(row(name).radio.disabled).toBe(true);
    expect(links()).toEqual(to);
  });

  it("leaves out what this copy of YouGrow doesn't have", async () => {
    await mount({ signups: SIGNUPS, payments: null, site: null, app: null });
    expect(rows().map((r) => r.words[0])).toEqual(["Waitlist sign-ups"]);
  });

  it("shows a member what there is, and lets them pick nothing", async () => {
    await mount(ALL, { isAdmin: false });
    expect(rows().every((r) => r.radio.disabled)).toBe(true);
    expect([host.querySelector("select")!.disabled, use(), host.textContent!.includes(W.member)]).toEqual([true, null, true]);
    expect(asked).toEqual([]);
    // Nor is a tool asked for the number they have.
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(ALL, { isAdmin: false, picked: "payments|dcn_stripe" });
    expect([asked, host.textContent!.includes(W.countingLast)]).toEqual([[], false]);
  });

  it("has the tick with it, where there is one", async () => {
    await mount(NONE, {}, createElement("p", { id: "tick" }, "Tag the links"));
    expect(host.querySelector("#tick")).not.toBeNull();
  });
});

describe("picking one", () => {
  it("asks what a tool's number came to only once it is chosen, and only once", async () => {
    let answer!: (r: Response) => void;
    said["payments|dcn_stripe"] = () => new Promise((resolve) => (answer = resolve));
    await mount(ALL);
    expect(asked).toEqual([]);
    await choose("Payments taken");
    expect(row("Payments taken").beside.textContent).toContain(W.countingLast);
    await act(async () => answer(Response.json({ said: "£700 last week" })));
    expect(row("Payments taken").beside.textContent).toContain("£700 last week");
    await choose("Waitlist sign-ups");
    await choose("Payments taken");
    expect(asked).toEqual(["payments|dcn_stripe"]);
  });

  it("asks again for one they went away from before it was counted", async () => {
    // A browser fails a request that is let go of.
    said["payments|dcn_stripe"] = (init) => new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("Let go of", "AbortError"))));
    await mount(ALL);
    await choose("Payments taken");
    await choose("Waitlist sign-ups");
    said["payments|dcn_stripe"] = () => Response.json({ said: "£700 last week" });
    await choose("Payments taken");
    expect(row("Payments taken").beside.textContent).toContain("£700 last week");
  });

  it("says when last week couldn't be counted, and still lets them pick it", async () => {
    said["payments|dcn_stripe"] = () => Response.json({ error: "unread" }, { status: 503 });
    await mount(ALL);
    await choose("Payments taken");
    expect(row("Payments taken").beside.textContent).toContain(W.notCounted);
    expect(use()!.disabled).toBe(false);
  });

  it("an app with several actions asks which, and one with one just takes it", async () => {
    said["event|pcn_club|workshop.booked"] = () => Response.json({ said: "14 last week" });
    await mount(ALL);
    expect(row("Something in your app").words[1]).toBe("From Kiln Club");
    await choose("Something in your app");
    expect([use()!.disabled, asked]).toEqual([true, []]);
    await chooseAction("event|pcn_club|workshop.booked");
    expect(row("Something in your app").beside.textContent).toContain("14 last week");
    await press();
    expect(sent).toEqual([["/api/admin/insights/result", { number: "event|pcn_club|workshop.booked" }]]);

    await act(async () => root.unmount());
    root = createRoot(host);
    await mount({ ...ALL, app: { state: "ready", options: [BOOKED] } });
    expect([host.querySelector("select"), row("Something in your app").words[1]]).toEqual([null, "Workshop bookings, from Kiln Club"]);
    await choose("Something in your app");
    expect(use()!.disabled).toBe(false);
  });

  it("a tool with two accounts asks whose, and never takes the first", async () => {
    said["payments|dcn_stripe"] = () => Response.json({ said: "£700 last week" });
    await mount(TWO);
    expect(row("Payments taken").words[1]).toBe("From Stripe");
    expect([...host.querySelectorAll("option")].map((o) => o.textContent)).toEqual([W.accountChoose, "Stripe for Kiln sandbox", "Stripe for Harbour Kiln Pottery"]);
    await choose("Payments taken");
    expect([use()!.disabled, asked]).toEqual([true, []]);
    await chooseAction("payments|dcn_stripe");
    expect(row("Payments taken").beside.textContent).toContain("£700 last week");
    await press();
    expect(sent).toEqual([["/api/admin/insights/result", { number: "payments|dcn_stripe" }]]);
  });

  it("one account that can be read, of several, says whose it is", async () => {
    await mount({ ...TWO, payments: { state: "ready", tool: "Stripe", options: [SANDBOX] } });
    expect([row("Payments taken").words[1], host.querySelector("select")]).toEqual(["From Stripe for Kiln sandbox", null]);
  });

  it("choosing an action picks its row, and two products' actions stay apart", async () => {
    said["event|pcn_shop|workshop.booked"] = () => Response.json({ said: null });
    await mount({ ...ALL, app: { state: "ready", options: [BOOKED, action("workshop.booked", "Workshop bookings", "pcn_shop", "Kiln Shop")] } });
    expect(row("Something in your app").words[1]).toBe("From Kiln Club and Kiln Shop");
    expect([...host.querySelectorAll("optgroup")].map((g) => [g.label, g.querySelector("option")!.value])).toEqual([["Kiln Club", "event|pcn_club|workshop.booked"], ["Kiln Shop", "event|pcn_shop|workshop.booked"]]);
    await chooseAction("event|pcn_shop|workshop.booked");
    expect(row("Something in your app").radio.checked).toBe(true);
    // There was nothing to count yet, so nothing is said.
    expect(row("Something in your app").beside.textContent).not.toContain("last week");
  });

  it("names three apps as a list", async () => {
    await mount({ ...ALL, app: { state: "ready", options: ["Club", "Shop", "Fair"].map((name) => action("workshop.booked", "Workshop bookings", `pcn_${name}`, `Kiln ${name}`)) } });
    expect(row("Something in your app").words[1]).toBe("From Kiln Club, Kiln Shop and Kiln Fair");
  });

  it("can't be changed while it is being saved, so what comes back is about what they see", async () => {
    let answer!: (r: Response) => void;
    saved = () => new Promise((resolve) => (answer = resolve));
    said["payments|dcn_stripe"] = () => Response.json({ said: "£700 last week" });
    await mount(ALL);
    await choose("Payments taken");
    await press();
    expect([rows().map((r) => r.radio.disabled), host.querySelector("select")!.disabled]).toEqual([[true, true, true], true]);
    await choose("Waitlist sign-ups");
    expect(row("Payments taken").radio.checked).toBe(true);
    await act(async () => answer(Response.json({ error: "not_offered" }, { status: 400 })));
    expect([alert(), row("Payments taken").radio.checked, rows().map((r) => r.radio.disabled), host.querySelector("select")!.disabled]).toEqual([W.notOffered, true, [false, false, false], false]);
  });

  it("saves it, then shows the page as it now is", async () => {
    await mount(NONE);
    await choose("Waitlist sign-ups");
    await press();
    expect(sent).toEqual([["/api/admin/insights/result", { number: "signups" }]]);
    expect(router.replace).toHaveBeenCalledWith("/admin/analytics");
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(alert()).toBeNull();
  });

  it("is saved once, however often the button is pressed", async () => {
    let answer!: (r: Response) => void;
    saved = () => new Promise((resolve) => (answer = resolve));
    await mount(NONE);
    await choose("Waitlist sign-ups");
    await press();
    expect(use()!.disabled).toBe(true);
    await press();
    await act(async () => answer(Response.json({})));
    expect([sent.length, use()!.disabled]).toEqual([1, false]);
  });

  it.each<[string, () => Response | Promise<Response>, string]>([
    ["it can't be counted any more", () => Response.json({ error: "not_offered" }, { status: 400 }), W.notOffered],
    ["they aren't an admin any more", () => Response.json({ error: "forbidden" }, { status: 403 }), W.member],
    ["the save failed", () => new Response("<html>", { status: 500 }), W.failed],
    ["nothing answered", () => Promise.reject(new Error("offline")), W.failed],
  ])("says so when %s, and stays", async (_name, answer, words) => {
    saved = answer;
    await mount(NONE);
    await choose("Waitlist sign-ups");
    await press();
    expect([alert(), router.replace.mock.calls.length, use()!.disabled]).toEqual([words, 0, false]);
  });

  it("forgets why the last save was turned down once they choose another, or press again", async () => {
    said["payments|dcn_stripe"] = () => Response.json({ said: "£700 last week" });
    said["event|pcn_club|workshop.booked"] = () => Response.json({ said: "14 last week" });
    saved = () => Response.json({ error: "not_offered" }, { status: 400 });
    await mount(ALL);
    await choose("Payments taken");
    await press();
    expect(alert()).toBe(W.notOffered);
    await choose("Waitlist sign-ups");
    expect(alert()).toBeNull();
    await press();
    expect(alert()).toBe(W.notOffered);
    await chooseAction("event|pcn_club|workshop.booked");
    expect(alert()).toBeNull();
    await press();
    let answer!: (r: Response) => void;
    saved = () => new Promise((resolve) => (answer = resolve));
    await press();
    expect(alert()).toBeNull();
    await act(async () => answer(Response.json({})));
  });

  it("has the place for what a choice came to before its words, so a screen reader says them", async () => {
    let answer!: (r: Response) => void;
    said["payments|dcn_stripe"] = () => new Promise((resolve) => (answer = resolve));
    await mount(ALL);
    const places = () => rows().map((r) => r.beside.querySelector("[aria-live=polite]"));
    const [, payments, action] = places();
    expect([payments!.textContent, action!.textContent]).toEqual(["", ""]);
    await choose("Payments taken");
    expect(payments!.textContent).toBe(W.countingLast);
    await act(async () => answer(Response.json({ said: "£700 last week" })));
    expect([payments!.textContent, places()[1] === payments, action!.textContent]).toEqual(["£700 last week", true, ""]);
  });
});

describe("something on their site", () => {
  const here = () => row(W.site);
  const beside = () => here().beside.textContent!;
  const offered = () => [...here().beside.querySelectorAll("option")].map((o) => [o.value, o.textContent]);

  it("is looked up once its row is taken, and never when the page opens", async () => {
    let answer!: (r: Response) => void;
    siteList = () => new Promise((resolve) => (answer = resolve));
    await mount(SITE);
    expect(rows().map((r) => r.words[0])).toEqual([W.signups, W.payments, W.site, W.app]);
    expect([here().words[1], beside().includes(W.siteLooking(GA)), asked]).toEqual(["Such as a booking or an order, from Google Analytics 4", false, []]);
    await choose(W.site);
    expect([beside().includes("Checking what's marked in Google Analytics 4"), use()!.disabled, asked]).toEqual([true, true, ["the site"]]);
    await act(async () => answer(Response.json({ accounts: [ORDERS] })));
    expect(beside()).not.toContain(W.siteLooking(GA));
    // They say which: a site marks things nobody wants more of.
    expect([offered(), use()!.disabled]).toEqual([[["", W.siteChoose], ["action|dcn_shop|order_placed", "Order placed"], ["action|dcn_shop|purchase", "Purchase"]], true]);
    expect(beside()).toContain("Not here? Mark it as a key event in Google Analytics 4, then reload this page.");
  });

  it("says what each came to without asking again, and is saved by its key", async () => {
    await mount({ ...SITE, app: null });
    await choose(W.site);
    await chooseAction("action|dcn_shop|purchase");
    expect(beside()).toContain("0 last week");
    await chooseAction("action|dcn_shop|order_placed");
    expect(beside()).toContain("14 last week");
    expect(asked).toEqual(["the site"]);
    await press();
    expect(sent).toEqual([["/api/admin/insights/result", { number: "action|dcn_shop|order_placed" }]]);
  });

  it("is looked up once, also when they go to another row before it is in", async () => {
    let answer!: (r: Response) => void;
    let gone = false;
    siteList = (init) => new Promise((resolve) => ((answer = resolve), init!.signal!.addEventListener("abort", () => (gone = true))));
    await mount(SITE);
    await choose(W.site);
    await choose(W.signups);
    expect([gone, beside().includes(W.siteLooking(GA))]).toEqual([false, false]);
    await act(async () => answer(Response.json({ accounts: [ORDERS] })));
    // Its row says nothing of it while they are at another.
    expect([row(W.signups).radio.checked, beside().includes("Not here?")]).toEqual([true, false]);
    await choose(W.site);
    expect([asked, offered().length]).toEqual([["the site"], 3]);
  });

  it("is let go of when they leave the page", async () => {
    let gone = false;
    siteList = (init) => new Promise(() => init!.signal!.addEventListener("abort", () => (gone = true)));
    await mount(SITE);
    await choose(W.site);
    await act(async () => root.unmount());
    root = createRoot(host);
    expect(gone).toBe(true);
  });

  it("just takes the only one there is", async () => {
    siteList = () => Response.json({ accounts: [marks(SHOP, ["purchase", "Purchase", "0 last week"])] });
    await mount({ ...SITE, app: null });
    await choose(W.site);
    expect([here().words[1], host.querySelector("select"), use()!.disabled]).toEqual(["Purchase, from Google Analytics 4", null, false]);
    expect(beside()).toContain("0 last week");
    expect(beside()).toContain("Not here?");
  });

  it("says what to do when nothing is marked", async () => {
    siteList = () => Response.json({ accounts: [marks(SHOP)] });
    await mount(SITE);
    await choose(W.site);
    expect(beside()).toContain("Nothing is marked as a key event in Google Analytics 4 yet. Mark a booking or an order there, then reload this page.");
    expect([beside().includes("Not here?"), use()!.disabled]).toEqual([false, true]);
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ["the app says no", () => Response.json({ error: "unread" }, { status: 503 })],
    ["nothing answers", () => Promise.reject(new Error("offline"))],
    ["the answer isn't one", () => new Response("<html>", { status: 200 })],
  ])("says it couldn't be checked when %s, and never that nothing is marked", async (_name, answer) => {
    siteList = answer;
    await mount(SITE);
    await choose(W.site);
    expect(beside()).toContain(W.notChecked);
    expect([beside().includes("Nothing is marked"), use()!.disabled]).toEqual([false, true]);
  });

  it("keeps two sites' actions apart, and says of one that can't be read why, with where to put it right", async () => {
    const [shop, blog] = [{ connectionId: "dcn_shop", source: `${GA} for Kiln shop` }, { connectionId: "dcn_blog", source: `${GA} for Kiln blog` }];
    siteList = () => Response.json({ accounts: [marks(shop, ["order_placed", "Order placed", "14 last week"]), marks(blog, ["order_placed", "Order placed", "2 last week"])] });
    await mount({ ...SITE, site: { state: "ready", tool: GA, accounts: [shop, blog] }, app: null });
    await choose(W.site);
    expect([...host.querySelectorAll("optgroup")].map((g) => [g.label, g.querySelector("option")!.value])).toEqual([[shop.source, "action|dcn_shop|order_placed"], [blog.source, "action|dcn_blog|order_placed"]]);
    await chooseAction("action|dcn_blog|order_placed");
    expect(beside()).toContain("2 last week");

    await act(async () => root.unmount());
    root = createRoot(host);
    siteList = () => Response.json({ accounts: [{ ...marks(shop), problem: { said: "Google Analytics 4 for Kiln shop has been paused since 2 November.", href: "/s" } }, marks(blog, ["order_placed", "Order placed", "2 last week"])] });
    await mount({ ...SITE, site: { state: "ready", tool: GA, accounts: [shop, blog] }, app: null });
    await choose(W.site);
    expect(here().words[1]).toBe("Order placed, from Google Analytics 4 for Kiln blog");
    expect(beside()).toContain("Google Analytics 4 for Kiln shop has been paused since 2 November.");
    expect(links()).toEqual([["Check it", "/s"]]);
  });

  it("says why the only one can't be read, and nothing of what it marks", async () => {
    siteList = () => Response.json({ accounts: [{ ...marks(SHOP), problem: { said: W.notChecked } }] });
    await mount(SITE);
    await choose(W.site);
    expect(beside()).toContain(W.notChecked);
    expect([beside().includes("Nothing is marked"), beside().includes("Not here?"), links().length, use()!.disabled]).toEqual([false, false, 0, true]);
  });

  it("asks for nothing on behalf of a member, who can pick none", async () => {
    await mount(SITE, { isAdmin: false });
    expect([here().radio.disabled, asked]).toEqual([true, []]);
  });

  it("starts at the one they have, once the list is in", async () => {
    await mount({ ...SITE, app: null }, { picked: "action|dcn_shop|purchase" });
    expect([here().radio.checked, host.querySelector("select")!.value, use()!.disabled, asked]).toEqual([true, "action|dcn_shop|purchase", false, ["the site"]]);
    expect(beside()).toContain("0 last week");
    // Another they choose goes before it.
    await chooseAction("action|dcn_shop|order_placed");
    expect(host.querySelector("select")!.value).toBe("action|dcn_shop|order_placed");
  });

  it("starts at none when the one they have isn't marked any more, or its account is gone", async () => {
    await mount({ ...SITE, app: null }, { picked: "action|dcn_shop|tour_booked" });
    expect([here().radio.checked, host.querySelector("select")!.value, use()!.disabled]).toEqual([true, "", true]);
    expect(beside()).toContain("The one you have isn't marked as a key event in Google Analytics 4 any more. YouGrow still counts it.");
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount({ ...SITE, app: null }, { picked: "action|dcn_gone|order_placed" });
    expect([rows().some((r) => r.radio.checked), use()!.disabled]).toEqual([false, true]);
    expect(links()).toContainEqual([W.keep, "/admin/analytics"]);
    await choose(W.site);
    expect(beside()).not.toContain("The one you have");
  });

  it("never takes the only one there is in place of the one they have", async () => {
    siteList = () => Response.json({ accounts: [marks(SHOP, ["purchase", "Purchase", "0 last week"])] });
    await mount({ ...SITE, app: null }, { picked: "action|dcn_shop|tour_booked" });
    expect([here().radio.checked, here().words[1], use()!.disabled]).toEqual([true, W.siteHint(GA), true]);
    expect(offered()).toEqual([["", W.siteChoose], ["action|dcn_shop|purchase", "Purchase"]]);
    expect(beside()).toContain(W.notMarkedNow(GA));
    await press();
    expect(sent).toEqual([]);
    // It is theirs to choose.
    await chooseAction("action|dcn_shop|purchase");
    await press();
    expect(sent).toEqual([["/api/admin/insights/result", { number: "action|dcn_shop|purchase" }]]);
  });

  it("says nothing of theirs, and takes no other, while the account it is from can't be read", async () => {
    const [shop, blog] = [{ connectionId: "dcn_shop", source: `${GA} for Kiln shop` }, { connectionId: "dcn_blog", source: `${GA} for Kiln blog` }];
    siteList = () => Response.json({ accounts: [{ ...marks(shop), problem: { said: "We couldn't read Google Analytics 4 for Kiln shop.", href: "/s" } }, marks(blog, ["newsletter_joined", "Newsletter joined", "2 last week"])] });
    await mount({ ...SITE, site: { state: "ready", tool: GA, accounts: [shop, blog] }, app: null }, { picked: "action|dcn_shop|order_placed" });
    expect([here().radio.checked, here().words[1], use()!.disabled]).toEqual([true, W.siteHint(GA), true]);
    expect(beside()).toContain("We couldn't read Google Analytics 4 for Kiln shop.");
    expect(beside()).not.toContain("The one you have");
    expect(offered()).toEqual([["", W.siteChoose], ["action|dcn_blog|newsletter_joined", "Newsletter joined"]]);
  });

  it("coming in late doesn't have what they went on to counted twice", async () => {
    let list!: (r: Response) => void;
    let payments!: (r: Response) => void;
    let gone = false;
    siteList = () => new Promise((resolve) => (list = resolve));
    said["payments|dcn_stripe"] = (init) => new Promise((resolve) => ((payments = resolve), init!.signal!.addEventListener("abort", () => (gone = true))));
    await mount({ ...SITE, app: null });
    await choose(W.site);
    await choose(W.payments);
    await act(async () => list(Response.json({ accounts: [ORDERS] })));
    expect([gone, asked]).toEqual([false, ["the site", "payments|dcn_stripe"]]);
    await act(async () => payments(Response.json({ said: "£700 last week" })));
    expect(row(W.payments).beside.textContent).toContain("£700 last week");
  });
});

describe("changing it", () => {
  it.each<[string, ResultOption, string]>([
    ["sign-ups", SIGNUPS, "signups"],
    ["payments", PAYMENTS, "payments|dcn_stripe"],
    ["an app's action", BOOKED, "event|pcn_club|workshop.booked"],
  ])("starts at %s they have, with a way back", async (_name, option, picked) => {
    said[picked] = () => Response.json({ said: "3 last week" });
    await mount(ALL, { picked });
    expect(row(option.number.kind === "event" ? "Something in your app" : option.name).radio.checked).toBe(true);
    if (option.number.kind === "event") expect(host.querySelector("select")!.value).toBe(picked);
    expect(links()).toContainEqual([W.keep, "/admin/analytics"]);
    expect(use()!.disabled).toBe(false);
  });

  it("starts at the account they have, of several", async () => {
    said["payments|dcn_stripe"] = () => Response.json({ said: "£700 last week" });
    await mount(TWO, { picked: "payments|dcn_stripe" });
    expect([row("Payments taken").radio.checked, host.querySelector("select")!.value]).toEqual([true, "payments|dcn_stripe"]);
  });

  it("starts at none when the one they have can't be picked any more", async () => {
    await mount(NONE, { picked: "payments|dcn_gone" });
    expect([rows().some((r) => r.radio.checked), use()!.disabled]).toEqual([false, true]);
    expect(links()).toContainEqual([W.keep, "/admin/analytics"]);
  });
});
