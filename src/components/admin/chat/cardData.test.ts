import { describe, expect, it, vi } from "vitest";
import { asCard, asLookPreview, cardListeners, carouselHears, choiceAsk, choiceButton, editorHears, pageHearsCard, statLine, withCard, type CanvasCardData, type CardChoice } from "./cardData";
import { BLOCK_KINDS } from "@/lib/sites/blocks/schema";

const card = (over: Record<string, unknown> = {}) => ({
  card: {
    kind: "email_style",
    id: "email_style",
    title: "Email style suggestion",
    url: "/admin/brand-kit/email-style",
    stats: [{ label: "header", value: "#000080" }],
    warnings: 0,
    ...over,
  },
});

describe("withCard", () => {
  const deck = (over: Partial<CanvasCardData> = {}): CanvasCardData => ({ kind: "raise_deck", id: "deck_1", title: "Acme pre-seed", url: "/admin/raise/decks/deck_1", stats: [], warnings: 0, ...over });
  const words = "We couldn't check the numbers against your cap table in Carta just now, so this went through unchecked. Check any figures before you share it.";
  it("replaces a card for the same draft, keeping the unchecked words when either card had them", () => {
    const other = deck({ id: "deck_2", url: "/admin/raise/decks/deck_2" });
    expect(withCard([deck({ unchecked: words }), other], deck({ title: "Acme pre-seed v2" }))).toEqual([other, deck({ title: "Acme pre-seed v2", unchecked: words })]);
    expect(withCard([deck()], deck({ unchecked: words }))).toEqual([deck({ unchecked: words })]);
    expect(withCard([deck()], deck({ title: "v2" }))).toEqual([deck({ title: "v2" })]);
    expect(withCard([], deck())).toEqual([deck()]);
  });
});

describe("asCard", () => {
  it("keeps a kind's note and link label, trimmed and clipped", () => {
    const r = asCard(card({ note: "  Suggestion — nothing changes until an admin applies it. ", cta: "Review and apply" }));
    expect(r).toMatchObject({ note: "Suggestion — nothing changes until an admin applies it.", cta: "Review and apply" });
    const long = asCard(card({ note: "n".repeat(500), cta: "c".repeat(500) }));
    expect(long?.note).toHaveLength(160);
    expect(long?.cta).toHaveLength(40);
  });

  it("keeps the words that say a draft's numbers went unchecked against the cap table, clipped, and drops anything else there", () => {
    const words = "We couldn't check the numbers against your cap table in Carta just now, so this went through unchecked. Check any figures before you share it.";
    expect(asCard(card({ unchecked: `  ${words} ` }))).toMatchObject({ unchecked: words });
    expect(asCard(card({ unchecked: "u".repeat(500) }))?.unchecked).toHaveLength(240);
    for (const unchecked of [undefined, "   ", { html: "<b>x</b>" }, 42]) expect(asCard(card({ unchecked }))).not.toHaveProperty("unchecked");
  });

  it("drops a note or label that isn't a string (or is blank), so the card's defaults show", () => {
    const r = asCard(card({ note: { html: "<b>x</b>" }, cta: 42 }));
    expect(r).not.toBeNull();
    expect(r).not.toHaveProperty("note");
    expect(r).not.toHaveProperty("cta");
    expect(asCard(card({ note: "   " }))).not.toHaveProperty("note");
  });

  it("leaves other kinds' cards as they were", () => {
    expect(asCard(card({ kind: "lifecycle", id: "j1", url: "/admin/lifecycle/j1" }))).toEqual({
      kind: "lifecycle",
      id: "j1",
      title: "Email style suggestion",
      subtitle: undefined,
      url: "/admin/lifecycle/j1",
      stats: [{ label: "header", value: "#000080" }],
      warnings: 0,
    });
  });

  it("rejects a link outside the admin app, and anything that isn't a card", () => {
    expect(asCard(card({ url: "https://evil.example.com/admin/" }))).toBeNull();
    expect(asCard(card({ url: "//evil.example.com/admin/" }))).toBeNull();
    expect(asCard(card({ url: "/api/agent/email-style" }))).toBeNull();
    expect(asCard(card({ id: 7 }))).toBeNull();
    expect(asCard({ status: "ok" })).toBeNull();
    expect(asCard(undefined)).toBeNull();
  });
});

describe("statLine", () => {
  it("reads each stat as its value then its label, a label first stat as \"version 2\", and a bare value alone", () => {
    expect(
      statLine("Investor deck", [
        { label: "slides", value: 12 },
        { label: "version", value: 2, labelFirst: true },
        { label: "", value: "Draft" },
      ]),
    ).toBe("Investor deck · 12 slides · version 2 · Draft");
    expect(statLine(undefined, [{ label: "answered", value: 5 }])).toBe("5 answered");
  });

  it("keeps a label first stat that came off the stream as a stat, and drops anything that isn't one", () => {
    const c = asCard(card({ stats: [{ label: "version", value: 3, labelFirst: true }, "junk", { value: 1 }] }));
    expect(c?.stats).toEqual([{ label: "version", value: 3, labelFirst: true }, { label: "", value: 1 }]);
    expect(statLine(c?.subtitle, c?.stats ?? [])).toBe("version 3 · 1");
  });
});

describe("pageHearsCard", () => {
  it("passes every card on while a page names what is in view, and Vizzy's data room cards whatever the page", () => {
    expect(pageHearsCard({ kind: "person_fields" }, true)).toBe(true);
    expect(pageHearsCard({ kind: "person_fields" }, false)).toBe(false);
    expect(pageHearsCard({ kind: "raise_room" }, false)).toBe(true);
  });
});

describe("cardListeners", () => {
  const saved = asCard(card())!;
  it("tells every listener until it unsubscribes", () => {
    const hub = cardListeners();
    const a: string[] = [];
    const b: string[] = [];
    const offA = hub.add((c) => a.push(c.id));
    hub.add((c) => b.push(c.id));
    hub.emit(saved);
    offA();
    hub.emit(saved);
    expect(a).toEqual(["email_style"]);
    expect(b).toEqual(["email_style", "email_style"]);
  });

  it("a listener that throws doesn't stop the others", () => {
    const hub = cardListeners();
    const heard: string[] = [];
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    hub.add(() => {
      throw new Error("boom");
    });
    hub.add((c) => heard.push(c.id));
    expect(() => hub.emit(saved)).not.toThrow();
    expect(heard).toEqual(["email_style"]);
    quiet.mockRestore();
  });
});

// A page plan (site_page): the outline and the looks are read and checked like the rest of the card.
const preview = {
  ground: "#F4F4F1",
  surface: "#EAEAE5",
  ink: "#1E1E1E",
  muted: "#55554F",
  link: "#2F5BEA",
  button: { fill: "#2F5BEA", ink: "#FFFFFF" },
  band: { ground: "#EAEAE5", ink: "#1E1E1E", muted: "#55554F" },
  border: "#8A8A80",
  hairline: "#D9D9D2",
  radius: 6,
  buttonRadius: 999,
  headingFont: "'Fraunces', Georgia, serif",
  bodyFont: "Inter, system-ui, sans-serif",
  headingWeight: 600,
  headlineUpper: false,
};
const plan = (over: Record<string, unknown> = {}) =>
  card({
    kind: "site_page",
    id: "box",
    title: "Page plan: Rare plant box",
    url: "/admin/launches/box/page",
    stats: [],
    outline: [
      { name: "Hero", says: "the offer in one line, from the idea", shown: true },
      { name: "Proof", says: "hidden: no quotes found word for word in your knowledge", shown: false },
    ],
    choice: { idea: "Rare plant box", replaces: false, looks: [{ key: "paper", label: "Paper", reason: "Your look", preview }, { key: "bold", label: "Bold", reason: "Suits a shop" }] },
    ...over,
  });

describe("a page plan card", () => {
  it("keeps the outline and the looks, with each look's drawing", () => {
    const r = asCard(plan())!;
    expect(r.outline).toEqual([
      { name: "Hero", says: "the offer in one line, from the idea", shown: true },
      { name: "Proof", says: "hidden: no quotes found word for word in your knowledge", shown: false },
    ]);
    expect(r.choice).toEqual({ idea: "Rare plant box", replaces: false, looks: [{ key: "paper", label: "Paper", reason: "Your look", preview }, { key: "bold", label: "Bold", reason: "Suits a shop" }] });
  });

  it("drops rows and looks that aren't what a plan sends, and caps them", () => {
    const r = asCard(
      plan({
        outline: [{ says: "no name" }, "Hero", { name: "Hero", says: 7 }, ...Array.from({ length: 9 }, (_, i) => ({ name: `B${i}`, says: "x" }))],
        choice: { idea: "Rare plant box", looks: [{ key: "Paper; color:red", label: "Paper" }, { key: "bold" }, { key: "dark", label: "Dark" }, { key: "paper", label: "Paper" }, { key: "clean", label: "Clean" }, { key: "friendly", label: "Friendly" }] },
      }),
    )!;
    expect(r.outline?.[0]).toEqual({ name: "Hero", says: "", shown: true });
    expect(r.outline!.length).toBeLessThanOrEqual(BLOCK_KINDS.length);
    // An arranged page has at most one block of each kind, so the card keeps every one, down to the Footer.
    const last = BLOCK_KINDS.length - 1;
    const every = Array.from({ length: BLOCK_KINDS.length + 1 }, (_, i) => ({ name: i === last ? "Footer" : `B${i}`, says: "x", shown: i !== 8 }));
    const all = asCard(plan({ outline: every }))!.outline!;
    expect(all).toHaveLength(BLOCK_KINDS.length);
    expect(all[last]).toEqual({ name: "Footer", says: "x", shown: true });
    expect(all[8]!.shown).toBe(false);
    // Only the first three looks are read, and of those only the well formed one is kept.
    expect(r.choice?.looks.map((l) => l.key)).toEqual(["dark"]);
    expect(asCard(plan({ choice: { idea: "", looks: [{ key: "paper", label: "Paper" }] } }))).not.toHaveProperty("choice");
    expect(asCard(plan({ choice: { idea: "Box", looks: [] } }))).not.toHaveProperty("choice");
    expect(asCard(plan({ outline: "Hero" }))).not.toHaveProperty("outline");
  });

  it("lists every slide of a carousel, up to the most one can have", () => {
    const slides = Array.from({ length: 30 }, (_, i) => ({ name: `${i + 1}. Words`, says: "x", shown: true }));
    const card = { kind: "post_carousel", id: "hub", title: "A day", url: "/admin/workspace/ws/create/p/carousel?post=hub", stats: [], warnings: 0, outline: slides };
    expect(asCard({ card })!.outline).toHaveLength(20);
  });

  it("draws a look only when every colour, number and font is plain", () => {
    expect(asLookPreview(preview)).toEqual(preview);
    expect(asLookPreview({ ...preview, ground: "url(https://evil.example.com/x)" })).toBeUndefined();
    expect(asLookPreview({ ...preview, ink: "red" })).toBeUndefined();
    expect(asLookPreview({ ...preview, headingFont: "x; background: url(a)" })).toBeUndefined();
    expect(asLookPreview({ ...preview, radius: -1 })).toBeUndefined();
    expect(asLookPreview({ ...preview, button: { fill: "#fff" } })).toBeUndefined();
    expect(asLookPreview("#fff")).toBeUndefined();
  });

  it("still needs a same-app link, as every card does", () => {
    expect(asCard(plan({ url: "https://evil.example.com" }))).toBeNull();
  });

  it("sends Write the draft, or Replace the draft, with the look picked", () => {
    const choice = asCard(plan())!.choice as CardChoice;
    expect(choiceAsk(choice, "bold")).toBe("Write the draft for Rare plant box in the Bold look");
    expect(choiceButton(choice)).toBe("Write the draft");
    expect(choiceAsk({ ...choice, replaces: true }, "paper")).toBe("Replace the draft for Rare plant box, in the Paper look");
    expect(choiceButton({ replaces: true })).toBe("Replace the draft");
    expect(choiceAsk(choice, "dark")).toBeNull();
  });
});

describe("an open carousel editor", () => {
  it("hears about its own post's slides, whatever the page names", () => {
    expect(pageHearsCard({ kind: "post_carousel" }, false)).toBe(true);
    expect([carouselHears({ kind: "post_carousel", id: "hub" }, "hub"), carouselHears({ kind: "post_carousel", id: "x" }, "hub"), carouselHears({ kind: "journey", id: "hub" }, "hub")]).toEqual([true, false, false]);
  });
});

describe("an open page editor and Vizzy's saves", () => {
  it("hears an idea's page whatever the page names", () => {
    expect(pageHearsCard({ kind: "site_page" }, false)).toBe(true);
    expect(pageHearsCard({ kind: "lifecycle" }, false)).toBe(false);
  });

  it("takes Vizzy's draft only for its own idea, never a plan, and only with nothing waiting to save", () => {
    expect(editorHears({ kind: "site_page", id: "box" }, "box")).toBe(true);
    expect(editorHears({ kind: "site_page", id: "other" }, "box")).toBe(false);
    expect(editorHears({ kind: "journey", id: "box" }, "box")).toBe(false);
    expect(editorHears({ kind: "site_page", id: "box", choice: { idea: "Box", looks: [], replaces: false } }, "box")).toBe(false);
  });
});
