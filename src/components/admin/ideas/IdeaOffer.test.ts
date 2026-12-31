// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { mergeOffer } from "@/lib/ideas/offer";
import { OFFER_COPY } from "@/lib/ideas/offerWords";
import { IdeaChangeSchema } from "@/lib/ideas/service";
import { standInLine } from "@/lib/ideas/words";
import type { Idea, IdeaOffer } from "@/lib/types/campaign";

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
  return show(createElement(IdeaCard, { campaignId: "shakes", idea, canEdit, archived: false, viewerId: "usr_admin", names: {}, says: { name, standIn: standInLine({ audience: { from: "brand_map", words: ["Café owners"] }, unread: false }) } }));
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  asked = [];
  saved = [];
  vizzy = (b) => Response.json(b.sentence ? { ok: true, draft: DRAFT } : { ok: true, claims: [] });
  // The routes' own rules: what a save takes, and how it joins what is there.
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (url === "/api/admin/ideas/draft") return asked.push(body), vizzy(body);
    if (url === "/api/admin/campaigns") return Response.json({ id: "shakes" }, { status: 201 });
    const change = IdeaChangeSchema.parse(body);
    saved.push(body);
    stored = { ...stored, ...(change.offer ? { offer: mergeOffer(stored.offer, change.offer, { userId: "usr_admin", nowIso: "2026-12-31T10:00:00.000Z" }) } : {}) };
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
    expect(stored.offer).toMatchObject({ run: "shop", audience: "Cafés", price: null, yes: null, unchecked: false, claims: [{ word: "Organic", proof: null }] });
    expect(text()).toContain(`“Organic”: ${OFFER_COPY.leftOut}`);
    expect(text()).toContain("Ordered, then Ordered again");
  });

  it("keeps the proof they type", async () => {
    await card({ offer: { what: "Milkshakes", unchecked: false, claims: [{ word: "organic", proof: null, by: "usr_admin", at: "2026-12-30" }] } });
    await press(/Change the lines/);
    await act(async () => host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0]!.click());
    expect(text()).toContain(OFFER_COPY.proofBlank);
    await type("What proves organic", "Certified by the county in 2026");
    await press(/Save the lines/);
    expect(stored.offer!.claims).toMatchObject([{ word: "organic", proof: "Certified by the county in 2026" }]);
    expect(asked).toEqual([]);
  });

  it("looks again when the words change, and asks about what it finds", async () => {
    await card({ offer: { what: "Milkshakes", unchecked: false } });
    await press(/Change the lines/);
    await type("What it is", "Award winning milkshakes");
    vizzy = () => Response.json({ ok: true, claims: ["Award winning"] });
    await press(/Save the lines/);
    expect(asked).toEqual([{ lines: { what: "Award winning milkshakes", audience: "", price: "" }, name: "Shakes" }]);
    expect(stored.offer).toMatchObject({ what: "Award winning milkshakes", unchecked: false, claims: [{ word: "Award winning", proof: null }] });
    expect(text()).toContain("Saved. “Award winning” needs proof before we write it.");
    expect(text()).toContain("You say “Award winning”. What proves it?");
    await press(/^Done$/);
    expect(text()).toContain("Change the lines");
  });

  it("saves the words all the same when it can't look, says nobody has, and checks them when asked", async () => {
    await card({ offer: { what: "Milkshakes", unchecked: false } });
    await press(/Change the lines/);
    await type("What it is", "Organic milkshakes");
    vizzy = () => Response.json({ error: "not_read" }, { status: 502 });
    await press(/Save the lines/);
    expect(stored.offer).toMatchObject({ what: "Organic milkshakes", unchecked: true });
    expect(text()).toContain(OFFER_COPY.unchecked);
    await press(/Check them now/);
    expect(text()).toContain(OFFER_COPY.notRead);
    expect(stored.offer!.unchecked).toBe(true);
    vizzy = () => Response.json({ ok: true, claims: ["organic"] });
    await press(/Check them now/);
    expect(saved.at(-1)).toEqual({ offer: { claims: [{ word: "organic", proof: null }] } });
    expect(text()).not.toContain(OFFER_COPY.unchecked);
    expect(text()).toContain(OFFER_COPY.leftOut);
  });

  it("when it can't read the sentence, says so and leaves their words as What it is", async () => {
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
      expect(box("What it is").value).toBe(SHAKES);
    }
  });

  it("says when the idea's own name makes the claim", async () => {
    await card({ offer: { what: "Milkshakes", unchecked: false, claims: [{ word: "organic", proof: null, by: null, at: "2026-12-30" }] } }, true, "Organic milkshakes");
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
    expect(stored.offer).toMatchObject({ run: "service", yes: null, then: [{ label: "Booked" }, { label: "Came back" }] });
    expect(asked).toEqual([]);
  });

  it("a member reads the lines, with what stands in for who it's for, and can change nothing", async () => {
    await card({ offer: { what: "Milkshakes", price: "£42 a crate", unchecked: true, yes: { count: 1200, words: "cafés take a crate" } } }, false);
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
    expect(stored.offer).toMatchObject({ what: SHAKES, unchecked: false });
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
  it("keep to house style", () => {
    const all = [...Object.values(OFFER_COPY), standInLine({ audience: null, unread: false }), standInLine({ audience: null, unread: true }), standInLine({ audience: { from: "brand_line", words: ["x"] }, unread: false })];
    for (const line of all) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
