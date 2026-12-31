// @vitest-environment jsdom
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultOption, ResultOptions } from "@/lib/results/options";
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
const NONE: ResultOptions = { signups: SIGNUPS, payments: { state: "not_connected", could: [{ tool: "Stripe", href: "/connect/stripe" }] }, app: { state: "no_product", href: "/admin/products" } };
const ALL: ResultOptions = { signups: SIGNUPS, payments: { state: "ready", tool: "Stripe", options: [PAYMENTS] }, app: { state: "ready", options: [BOOKED, JOINED] } };
const SANDBOX: ResultOption = { ...PAYMENTS, number: { kind: "payments", connectionId: "dcn_sandbox" }, source: "Stripe for Kiln sandbox" };
const REAL: ResultOption = { ...PAYMENTS, source: "Stripe for Harbour Kiln Pottery" };
/** The same tool connected twice. */
const TWO: ResultOptions = { signups: SIGNUPS, payments: { state: "ready", tool: "Stripe", options: [SANDBOX, REAL] }, app: null };

let root: Root;
let host: HTMLDivElement;
let asked: string[];
let sent: unknown[];
/** What the server says of last week, by key, and of a save. */
let said: Record<string, (init?: RequestInit) => Response | Promise<Response>>;
let saved: () => Response | Promise<Response>;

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
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        sent.push([url, JSON.parse(String(init.body))]);
        return saved();
      }
      const key = new URL(url, "http://localhost").searchParams.get("number")!;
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
  ])("says so for %s", async (_name, options, name, hint, to) => {
    await mount(options);
    expect(row(name).words).toEqual([name, hint]);
    expect(row(name).radio.disabled).toBe(true);
    expect(links()).toEqual(to);
  });

  it("leaves out what this copy of YouGrow doesn't have", async () => {
    await mount({ signups: SIGNUPS, payments: null, app: null });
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
