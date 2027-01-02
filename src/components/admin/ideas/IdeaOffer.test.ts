// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { mergeOffer } from "@/lib/ideas/offer";
import { foundText, OFFER_COPY } from "@/lib/ideas/offerWords";
import { IdeaChangeSchema } from "@/lib/ideas/service";
import { standInLine } from "@/lib/ideas/words";
import { isUnchecked, wordsKey } from "@/lib/ideas/wordsKey";
import type { StepChoices } from "@/lib/ideas/stepCounts";
import type { Idea, IdeaOffer } from "@/lib/types/campaign";
import { WORK_COPY } from "@/lib/work/screenWords";

// What are you making?, the five lines and the question about proof, as an admin and a member use them
// (IDEA_OFFER_ENABLED, Work task 87), on the card and on New idea.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const { IdeaCard } = await import("./IdeaCard");
const { NewLaunchForm } = await import("../NewLaunchForm");

const SHAKES = "Organic milkshakes in glass bottles, for cafés";
const DRAFT = { run: "shop", what: "Milkshakes in glass bottles", audience: "Cafés", price: null, yes: null, then: ["Ordered", "Ordered again"], claims: ["Organic"] };

let root: Root;
let host: HTMLDivElement;
let asked: Array<Record<string, unknown>>;
let saved: Array<Record<string, unknown>>;
/** What Vizzy answers: a draft or claims, or an error with its status. */
let vizzy: (body: Record<string, unknown>) => Response;
let stored: Idea;
/** The name the server has for it. */
let named: string;
/** Lines Vizzy has looked at. */
const looked = (offer: IdeaOffer, name = "Shakes"): IdeaOffer => ({ ...offer, looked: wordsKey(offer, name) });

const text = () => (host.textContent ?? "").replace(/\s+/g, " ");
const show = (screen: ReactElement) => act(async () => root.render(screen));
const press = (words: RegExp) =>
  act(async () => {
    const b = [...host.querySelectorAll("button")].find((x) => words.test(x.textContent ?? ""));
    if (!b) throw new Error(`no button ${words}: ${text()}`);
    b.click();
  });
const box = (label: string) => {
  const el = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`) ?? [...host.querySelectorAll("label")].find((l) => l.querySelector("span")?.textContent === label)?.querySelector<HTMLInputElement>("input, textarea, select");
  if (!el) throw new Error(`no box ${label}`);
  return el;
};
const type = (label: string, value: string) =>
  act(async () => {
    const el = box(label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });

const card = (idea: Idea = {}, canEdit = true, name = "Shakes") => {
  stored = idea;
  named = name;
  return show(createElement(IdeaCard, { campaignId: "shakes", idea, canEdit, archived: false, viewerId: "usr_admin", names: {}, says: { name, standIn: standInLine({ audience: { from: "brand_map", words: ["Café owners"] }, unread: false }) } }));
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  asked = [];
  saved = [];
  named = "Shakes";
  vizzy = (b) => Response.json(b.sentence ? { ok: true, draft: DRAFT } : { ok: true, claims: [] });
  // The routes' own rules: what a save takes, and how it joins what is there.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (url === "/api/admin/ideas/draft") return asked.push(body), vizzy(body);
    if (url === "/api/admin/campaigns") return Response.json({ id: "shakes" }, { status: 201 });
    const change = IdeaChangeSchema.parse(body);
    saved.push(body);
    stored = { ...stored, ...(change.offer ? { offer: mergeOffer(stored.offer, change.offer, { userId: "usr_admin", nowIso: "2026-12-31T10:00:00.000Z" }, named) } : {}) };
    return Response.json({ ok: true, idea: stored, changed: true, archived: null });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  router.push.mockReset();
});

describe("on the idea's card", () => {
  it("one sentence fills the lines, a word with no proof is marked, and nothing is saved until Save", async () => {
    await card();
    expect(text()).toContain(OFFER_COPY.ask);
    await type(OFFER_COPY.ask, SHAKES);
    await press(/with Vizzy/);
    expect(asked).toEqual([{ sentence: SHAKES, name: "Shakes" }]);
    expect(saved).toEqual([]);
    expect(box("What it is").value).toBe("Milkshakes in glass bottles");
    expect(text()).toContain("You say “Organic”. What proves it?");
    await press(/Save the lines/);
    // The words are the ones it just read, so it isn't asked again.
    expect(asked).toHaveLength(1);
    expect(stored.offer).toMatchObject({ run: "shop", audience: "Cafés", claims: [{ word: "Organic", proof: null }] });
    expect(isUnchecked(stored.offer, "Shakes")).toBe(false);
    expect(text()).toContain(`“Organic”: ${OFFER_COPY.leftOut}`);
    expect(text()).toContain("Ordered, then Ordered again");
  });

  it("keeps the proof they type", async () => {
    await card({ offer: looked({ what: "Milkshakes", claims: [{ word: "organic", proof: null, by: "usr_admin", at: "2026-12-30" }] }) });
    await press(/Change the lines/);
    await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!.click());
    expect(text()).toContain(OFFER_COPY.proofBlank);
    await type("What proves organic", "Certified by the county in 2026");
    await press(/Save the lines/);
    expect(stored.offer!.claims).toMatchObject([{ word: "organic", proof: "Certified by the county in 2026" }]);
    expect(asked).toEqual([]);
  });

  it("looks again when the words change, and asks about what it finds", async () => {
    await card({ offer: looked({ what: "Milkshakes" }) });
    await press(/Change the lines/);
    await type("What it is", "Award winning milkshakes");
    vizzy = () => Response.json({ ok: true, claims: ["Award winning"] });
    await press(/Save the lines/);
    expect(asked).toEqual([{ lines: { what: "Award winning milkshakes", audience: "", price: "" }, name: "Shakes" }]);
    expect(stored.offer).toMatchObject({ what: "Award winning milkshakes", claims: [{ word: "Award winning", proof: null }] });
    expect(isUnchecked(stored.offer, "Shakes")).toBe(false);
    expect(text()).toContain("Saved. “Award winning” needs proof before we write it.");
    expect(text()).toContain("You say “Award winning”. What proves it?");
    // A change since that save would be lost, so the button says Cancel again.
    await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!.click());
    await type("What proves Award winning", "Best shake, county show 2026");
    await expect(press(/^Done$/)).rejects.toThrow("no button");
    await type("What proves Award winning", "");
    await press(/^Done$/);
    expect(text()).toContain("Change the lines");
  });

  it("saves the words all the same when it can't look, says nobody has, and checks them when asked", async () => {
    await card({ offer: looked({ what: "Milkshakes" }) });
    await press(/Change the lines/);
    await type("What it is", "Organic milkshakes");
    vizzy = () => Response.json({ error: "not_read" }, { status: 502 });
    await press(/Save the lines/);
    expect(stored.offer).toMatchObject({ what: "Organic milkshakes" });
    expect(text()).toContain(OFFER_COPY.unchecked);
    await press(/Check them now/);
    // The lines are there already, so it never says to fill them in.
    expect(text()).toContain(OFFER_COPY.notLooked);
    vizzy = () => Response.json({ error: "drafts_used" }, { status: 429 });
    await press(/Check them now/);
    expect(text()).toContain(OFFER_COPY.looksUsed);
    expect(isUnchecked(stored.offer, "Shakes")).toBe(true);
    vizzy = () => Response.json({ ok: true, claims: ["organic"] });
    await press(/Check them now/);
    expect(saved.at(-1)).toEqual({ offer: { claimsFound: ["organic"], looked: wordsKey({ what: "Organic milkshakes" }, "Shakes") } });
    // It asks there and then, as a save does.
    expect(text()).toContain("Saved. “organic” needs proof before we write it.");
    expect(text()).toContain("You say “organic”. What proves it?");
    await press(/^Done$/);
    expect(text()).not.toContain(OFFER_COPY.unchecked);
    expect(text()).toContain(OFFER_COPY.leftOut);
  });

  it("when it can't read the sentence, says so and leaves it there to try again or type by hand", async () => {
    for (const [status, error, words] of [
      [502, "not_read", OFFER_COPY.notRead],
      [429, "drafts_used", OFFER_COPY.used],
    ] as const) {
      vizzy = () => Response.json({ error }, { status });
      await act(() => root.unmount());
      root = createRoot(host);
      await card();
      await type(OFFER_COPY.ask, SHAKES);
      await press(/with Vizzy/);
      expect(text()).toContain(words);
      expect(box(OFFER_COPY.ask).value).toBe(SHAKES);
      vizzy = () => Response.json({ ok: true, draft: DRAFT });
      await press(/with Vizzy/);
      expect(text()).not.toContain(words);
      expect(box("What it is").value).toBe("Milkshakes in glass bottles");
      await press(/^Cancel$/);
      await press(/myself/);
      expect(box("What it is").value).toBe(SHAKES);
    }
  });

  it("says when the idea's own name makes the claim", async () => {
    await card({ offer: looked({ what: "Milkshakes", claims: [{ word: "organic", proof: null, by: null, at: "2026-12-30" }] }, "Organic milkshakes") }, true, "Organic milkshakes");
    expect(text()).toContain(OFFER_COPY.proofInName);
    await press(/Change the lines/);
    expect(text()).toContain(OFFER_COPY.proofInName);
    expect(text()).not.toContain(OFFER_COPY.takeOff);
  });

  it("a line half filled in never blocks the save, and says it isn't kept", async () => {
    await card();
    await press(/myself/);
    await type("Closest to", "service");
    await press(/Start with Booked, then Came back/);
    await type("Do what", "people book");
    expect(text()).toContain(OFFER_COPY.yesNeedsNumber);
    await press(/Save the lines/);
    expect(stored.offer).toMatchObject({ run: "service", then: [{ label: "Booked" }, { label: "Came back" }] });
    expect(asked).toEqual([]);
  });

  it("sorts the one sentence an idea started with into the rest of its lines", async () => {
    await card({ offer: { what: SHAKES } });
    expect(text()).toContain(OFFER_COPY.unchecked);
    await press(/Change the lines/);
    vizzy = () => Response.json({ error: "not_read" }, { status: 502 });
    await press(/with Vizzy/);
    expect(text()).toContain(OFFER_COPY.notRead);
    expect(box("What it is").value).toBe(SHAKES);
    vizzy = () => Response.json({ ok: true, draft: DRAFT });
    await press(/with Vizzy/);
    expect(asked.at(-1)).toEqual({ sentence: SHAKES, name: "Shakes" });
    expect(box("Who it's for").value).toBe("Cafés");
    expect(text()).not.toContain(OFFER_COPY.read);
    await press(/Save the lines/);
    expect(stored.offer).toMatchObject({ run: "shop", what: "Milkshakes in glass bottles", audience: "Cafés" });
    expect(text()).not.toContain(OFFER_COPY.unchecked);
  });

  it("saves only what they changed, and nothing at all when they changed nothing", async () => {
    await card({ offer: looked({ what: "Milkshakes", audience: "Cafés", claims: [{ word: "vegan", proof: null, by: null, at: "2026-12-30" }] }) });
    await press(/Change the lines/);
    await press(/Save the lines/);
    expect(saved).toEqual([]);
    expect(text()).toContain("Change the lines");
    await press(/Change the lines/);
    await type("How many", "30");
    await press(/Save the lines/);
    expect(saved).toEqual([{ offer: { yes: { count: 30, words: "people" } } }]);
    expect(asked).toEqual([]);
  });

  it("looks again at a word taken off the list and typed again", async () => {
    await card({ offer: looked({ what: "Organic milkshakes", claims: [{ word: "organic", proof: null, by: null, at: "2026-12-30" }] }) });
    await press(/Change the lines/);
    await type("What it is", "Milkshakes");
    await press(/Take it off the list/);
    await type("What it is", "Organic milkshakes");
    vizzy = () => Response.json({ ok: true, claims: ["organic"] });
    await press(/Save the lines/);
    expect(asked).toHaveLength(1);
    expect(stored.offer!.claims).toMatchObject([{ word: "organic", proof: null }]);
    // Nobody can look: the word is still said, so it stays on the list.
    await press(/Change the lines/);
    await type("What it is", "Milkshakes");
    await press(/Take it off the list/);
    await type("What it is", "Organic milkshakes");
    vizzy = () => Response.json({ error: "drafts_used" }, { status: 429 });
    await press(/Save the lines/);
    expect(stored.offer!.claims).toMatchObject([{ word: "organic", proof: null }]);
  });

  it("never undoes what a colleague saved meanwhile, though the page has read theirs since", async () => {
    await card();
    await press(/myself/);
    await type("What it is", "Milkshakes");
    // Their save comes in with the answer to a click on this same card.
    const theirs = looked({ run: "shop", audience: "Cafés", price: "£42 a crate", claims: [{ word: "handmade", proof: "By us, in Leeds", by: "usr_other", at: "2026-12-31" }] });
    stored = { offer: theirs };
    await press(/^Testing$/);
    await type("What it is", "Creamy milkshakes");
    await press(/Save the lines/);
    expect(stored.offer).toMatchObject({ ...theirs, what: "Creamy milkshakes" });
    expect(isUnchecked(stored.offer, "Shakes")).toBe(true);
  });

  it("asks about a word again though a colleague took it off, once this page types it back", async () => {
    await card({ offer: looked({ what: "Organic milkshakes", claims: [{ word: "organic", proof: "Certified", by: null, at: "2026-12-30" }] }) });
    await press(/Change the lines/);
    stored = { offer: looked({ what: "Milkshakes", claims: null }) };
    await type("What it is", "Organic milkshakes in jars");
    vizzy = () => Response.json({ ok: true, claims: ["Organic"] });
    await press(/Save the lines/);
    expect(stored.offer).toMatchObject({ what: "Organic milkshakes in jars", claims: [{ word: "organic", proof: null }] });
    expect(text()).toContain(`“organic”: ${OFFER_COPY.leftOut}`);
  });

  it("says to reload when the idea was renamed after the page opened, as its words can't be checked from here", async () => {
    await card({ offer: { what: "Milkshakes" } });
    named = "Organic shakes";
    await press(/Check them now/);
    expect(isUnchecked(stored.offer, named)).toBe(true);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(OFFER_COPY.moved);
  });

  it("keeps what was typed while it was just a list", async () => {
    await card({ offer: looked({ what: "Milkshakes" }) });
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      stored = { ...stored, ...(JSON.parse(String(init.body)) as Idea) };
      return Response.json({ ok: true, idea: stored, changed: true, archived: null });
    });
    await press(/Change the lines/);
    await type("What it costs", "£42 a crate");
    await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(text()).not.toContain("What it costs");
    await press(/Make it an idea/);
    expect(box("What it costs").value).toBe("£42 a crate");
  });

  it("leaves the keyboard where the work goes on, as the lines open and close", async () => {
    await card();
    const byHand = [...host.querySelectorAll("button")].find((b) => /myself/.test(b.textContent ?? ""))!;
    byHand.focus();
    await press(/myself/);
    expect(document.activeElement).toBe(box("What it is"));
    await type("What it is", "Milkshakes");
    await press(/Save the lines/);
    expect(document.activeElement?.textContent).toBe("Change the lines");
  });

  it("takes the keyboard nowhere as the page opens", async () => {
    await card({ offer: looked({ what: "Milkshakes" }) });
    expect(document.activeElement).toBe(document.body);
  });

  it("shows what it is closest to when that is all they picked, and keeps it", async () => {
    await card();
    await press(/myself/);
    expect(box("Closest to").value).toBe("");
    await type("Closest to", "shop");
    await press(/Save the lines/);
    expect(saved).toEqual([{ offer: { run: "shop" } }]);
    expect(text()).not.toContain(OFFER_COPY.ask);
    expect(text()).toContain("Closest to");
    await press(/Change the lines/);
    expect(box("Closest to").value).toBe("shop");
    await type("Closest to", "none");
    await press(/Save the lines/);
    expect(stored.offer).toEqual({ run: null });
    expect(text()).toContain(OFFER_COPY.runNone);
  });

  it("forgets that a reading failed once the lines are typed and saved", async () => {
    await card();
    vizzy = () => Response.json({ error: "not_read" }, { status: 502 });
    await type(OFFER_COPY.ask, "Milkshakes");
    await press(/with Vizzy/);
    expect(text()).toContain(OFFER_COPY.notRead);
    await press(/myself/);
    await press(/Save the lines/);
    await press(/Change the lines/);
    expect(text()).not.toContain(OFFER_COPY.notRead);
  });

  it("says a new name hasn't been looked at", async () => {
    await card({ offer: looked({ what: "Milkshakes" }, "Shakes") }, true, "Organic shakes");
    expect(text()).toContain(OFFER_COPY.unchecked);
    vizzy = () => Response.json({ ok: true, claims: ["organic"] });
    await press(/Check them now/);
    expect(asked).toEqual([{ lines: { what: "Milkshakes", audience: "", price: "" }, name: "Organic shakes" }]);
    expect(text()).not.toContain(OFFER_COPY.unchecked);
    expect(text()).toContain(OFFER_COPY.proofInName);
  });

  it("a member reads the lines, with what stands in for who it's for, and can change nothing", async () => {
    await card({ offer: { what: "Milkshakes", price: "£42 a crate", yes: { count: 1200, words: "cafés take a crate" } } }, false);
    expect(text()).toContain("1,200 cafés take a crate");
    expect(text()).toContain("Not said yet. For now, what we write uses Café owners, from your brand map.");
    expect(text()).toContain(OFFER_COPY.unchecked);
    expect(host.querySelectorAll("button, input, textarea, select")).toHaveLength(0);
    await card({}, false);
    expect(text()).not.toContain(OFFER_COPY.ask);
  });

  it("is as it was while the switch is off", async () => {
    await show(createElement(IdeaCard, { campaignId: "shakes", idea: { offer: { what: "Milkshakes" } }, canEdit: true, archived: false, viewerId: "usr_admin", names: {} }));
    expect(text()).not.toContain("What it is");
    expect(text()).not.toContain(OFFER_COPY.ask);
  });
});

describe("on New idea", () => {
  const form = (offer: boolean) => show(createElement(NewLaunchForm, { hypothesis: true, offer }));
  const create = () => act(async () => void host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

  it("saves the lines with the hypothesis, once the idea is made", async () => {
    named = "Organic shakes";
    await form(true);
    await type("Launch name", "Organic shakes");
    await type(OFFER_COPY.ask, SHAKES);
    await press(/with Vizzy/);
    await type("What it costs", "£42 a crate");
    await create();
    expect(asked.map((a) => Object.keys(a))).toEqual([["sentence", "name"], ["lines", "name"]]);
    expect(saved).toHaveLength(1);
    expect(stored.offer).toMatchObject({ what: "Milkshakes in glass bottles", price: "£42 a crate", claims: [{ word: "Organic", proof: null }] });
    expect(router.push).toHaveBeenCalledWith("/admin/launches/shakes");
  });

  it("keeps a sentence nobody pressed the button on as What it is", async () => {
    stored = {};
    await form(true);
    await type("Launch name", "Shakes");
    await type(OFFER_COPY.ask, SHAKES);
    await create();
    expect(stored.offer).toMatchObject({ what: SHAKES });
    expect(isUnchecked(stored.offer, "Shakes")).toBe(false);
  });

  it("looks before the idea is made, and once when Create is pressed again", async () => {
    stored = {};
    const calls: string[] = [];
    const real = globalThis.fetch;
    let taken = true;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(url);
      return url === "/api/admin/campaigns" && taken ? Response.json({ error: "id_taken", message: "Taken." }, { status: 409 }) : real(url, init);
    });
    vizzy = () => Response.json({ ok: true, claims: ["Organic"] });
    await form(true);
    await type("Launch name", "Shakes");
    await type(OFFER_COPY.ask, SHAKES);
    await create();
    expect(calls).toEqual(["/api/admin/ideas/draft", "/api/admin/campaigns"]);
    expect(text()).toContain("Taken.");
    expect(box("What it is").value).toBe(SHAKES);
    expect(text()).toContain("You say “Organic”. What proves it?");
    taken = false;
    await create();
    expect(calls.slice(2)).toEqual(["/api/admin/campaigns", "/api/admin/campaigns/shakes/idea"]);
    expect(stored.offer).toMatchObject({ what: SHAKES, claims: [{ word: "Organic", proof: null }] });
  });

  it("tries again when the idea is made and its lines don't save", async () => {
    stored = {};
    const real = globalThis.fetch;
    let down = true;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (url.endsWith("/idea") && down ? Response.json({}, { status: 500 }) : real(url, init)));
    await form(true);
    await type("Launch name", "Shakes");
    await type(OFFER_COPY.ask, SHAKES);
    await create();
    expect(text()).toContain("Your launch is made, but the rest didn't save. Try again, or add it on its Overview.");
    await press(/^Try again$/);
    expect(router.push).not.toHaveBeenCalled();
    expect(text()).toContain("the rest didn't save");
    down = false;
    await press(/^Try again$/);
    expect(stored.offer).toMatchObject({ what: SHAKES });
    expect(router.push).toHaveBeenCalledWith("/admin/launches/shakes");
  });

  it("holds every box while it is being made, so nothing typed meanwhile is lost", async () => {
    let read: (r: Response) => void = () => undefined;
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (url === "/api/admin/ideas/draft" ? new Promise<Response>((ok) => (read = ok)) : real(url, init)));
    stored = {};
    await form(true);
    await type("Launch name", "Shakes");
    await type(OFFER_COPY.ask, SHAKES);
    await create();
    const boxes = [...host.querySelectorAll<HTMLInputElement>("input, textarea, select")];
    expect(boxes.length).toBeGreaterThan(5);
    expect(boxes.filter((b) => !b.disabled)).toEqual([]);
    await act(async () => read(Response.json({ ok: true, claims: [] })));
    expect(router.push).toHaveBeenCalledWith("/admin/launches/shakes");
  });

  it("says so when the network drops, and keeps what was typed", async () => {
    vi.stubGlobal("fetch", async (url: string) => {
      if (url === "/api/admin/ideas/draft") return Response.json({ ok: true, claims: [] });
      throw new TypeError("Failed to fetch");
    });
    await form(true);
    await type("Launch name", "Shakes");
    await type(OFFER_COPY.ask, SHAKES);
    await create();
    expect(text()).toContain("Could not create the launch. Please try again.");
    expect(box("What it is").value).toBe(SHAKES);
    expect(text()).toContain("Create launch");
  });

  it("says both when neither the task nor the lines went with it, and does each", async () => {
    stored = {};
    const real = globalThis.fetch;
    let down = true;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.startsWith("/api/admin/work/tasks/")) return Response.json({}, { status: down ? 500 : 200 });
      return url.endsWith("/idea") && down ? Response.json({}, { status: 500 }) : real(url, init);
    });
    await show(createElement(NewLaunchForm, { hypothesis: true, offer: true, initialName: "Shakes", workTask: { ref: 7, brandId: "ten_A" } }));
    await type(OFFER_COPY.ask, SHAKES);
    await create();
    expect(text()).toContain(WORK_COPY.launchLinkFailed);
    expect(text()).toContain("the rest didn't save");
    down = false;
    await press(/^Try again$/);
    expect(stored.offer).toMatchObject({ what: SHAKES });
    expect(router.push).not.toHaveBeenCalled();
    expect(text()).not.toContain("the rest didn't save");
    await press(new RegExp(`^${WORK_COPY.linkTaskAgain}$`));
    expect(router.push).toHaveBeenCalledWith("/admin/launches/shakes");
  });

  it("asks for none of it while the switch is off, or when it's left empty", async () => {
    for (const offer of [false, true]) {
      stored = {};
      await act(() => root.unmount());
      root = createRoot(host);
      await form(offer);
      expect(text().includes(OFFER_COPY.ask)).toBe(offer);
      await type("Launch name", "Shakes");
      await create();
      expect(saved).toEqual([]);
      expect(asked).toEqual([]);
    }
  });
});

describe("the words", () => {
  it("name every word just found", () => {
    expect(foundText(["organic", "vegan"])).toBe("Saved. “organic” and “vegan” need proof before we write them.");
    expect(foundText(["organic", "vegan", "local"])).toContain("“organic”, “vegan” and “local” need");
  });

  it("keep to house style", () => {
    const all = [...Object.values(OFFER_COPY), standInLine({ audience: null, unread: false }), standInLine({ audience: null, unread: true }), standInLine({ audience: { from: "brand_line", words: ["x"] }, unread: false })];
    for (const line of all) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("what each step counts (IDEA_SIGNALS_ENABLED)", () => {
  const ORDERED = { kind: "event", connectionId: "pcn_shop", event: "crate.ordered", times: 1 } as const;
  const CHOICES: StepChoices = { state: "ready", actions: [{ connectionId: "pcn_shop", event: "crate.ordered", name: "Crate ordered", source: "Shake shop", alsoIn: ["Juices"] }] };
  const offer: IdeaOffer = { run: "shop", what: "Milkshakes", yes: { count: 5, words: "cafés take a crate" }, then: [{ id: "st_aaaaaaaa", label: "First crate" }, { id: "st_bbbbbbbb", label: "Reordered" }] };
  const counting = (choices: StepChoices | null, idea: Idea = { offer: looked(offer) }) => {
    stored = idea;
    return show(createElement(IdeaCard, { campaignId: "shakes", idea, canEdit: true, archived: false, viewerId: "usr_admin", names: {}, says: { name: "Shakes", standIn: "", counting: choices } }));
  };
  const select = (part: RegExp) => [...host.querySelectorAll("label")].filter((l) => part.test(l.textContent ?? "")).map((l) => host.querySelector(`[id="${l.htmlFor}"]`) as HTMLSelectElement | null);
  const choose = (el: HTMLSelectElement, value: string) =>
    act(async () => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });

  it("picks an action, how often and which step is the yes, and sends only that", async () => {
    await counting(CHOICES);
    await press(/Change the lines/);
    expect(text()).toContain("Crate ordered, from Shake shop");
    await choose(select(/^What it counts, step 1/)[0]!, "pcn_shop|crate.ordered");
    expect(text()).toContain("Juices counts Crate ordered too. If they're different products, give each its own action.");
    await choose(select(/^What it counts, step 2/)[0]!, "pcn_shop|crate.ordered");
    // Picked again, it starts as the people who came back.
    expect([1, 2].map((n) => select(new RegExp(`^How often, step ${n}`))[0]!.value)).toEqual(["1", "2"]);
    const yes = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(yes.map((y) => y.checked), "nobody has picked").toEqual([false, false]);
    await act(async () => yes[1]!.click());
    expect(yes.map((y) => y.checked)).toEqual([false, true]);
    await press(/Save the lines/);
    expect(saved.at(-1)).toEqual({ offer: { then: [{ id: "st_aaaaaaaa", label: "First crate", counts: ORDERED }, { id: "st_bbbbbbbb", label: "Reordered", counts: { ...ORDERED, times: 2 }, isYes: true }] } });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("sends nothing of it when only the words of a step change", async () => {
    await counting(CHOICES, { offer: looked({ ...offer, yes: { ...offer.yes!, step: "st_bbbbbbbb" }, then: [{ ...offer.then![0]!, counts: ORDERED }, offer.then![1]!] }) });
    await press(/Change the lines/);
    await type("Step 1", "A first crate");
    await press(/Save the lines/);
    expect(saved.at(-1)).toEqual({ offer: { then: [{ id: "st_aaaaaaaa", label: "A first crate" }, { id: "st_bbbbbbbb", label: "Reordered" }] } });
  });

  it("says an app's own two words count the people it invited, with nothing to pick", async () => {
    await counting({ state: "none" }, { offer: looked({ ...offer, run: "app", then: [{ id: "st_aaaaaaaa", label: "Signed up" }] }) });
    await press(/Change the lines/);
    expect(select(/^What it counts/)[0]!.value).toBe("signedUp");
    expect(text()).not.toContain("Nothing yet");
  });

  it("says what is in the way, and nothing at all while the switch is off", async () => {
    await counting({ state: "no_product", href: "/admin/products" });
    await press(/Change the lines/);
    expect(text()).toContain("Connect your shop or app, and you can pick what each step counts. Open Products");
    expect(text()).not.toContain(OFFER_COPY.thenHint);
    await act(async () => root.unmount());
    root = createRoot(host);
    await counting(null);
    await press(/Change the lines/);
    expect(text()).toContain(OFFER_COPY.thenHint);
    expect(text()).not.toContain("What it counts");
  });
});
