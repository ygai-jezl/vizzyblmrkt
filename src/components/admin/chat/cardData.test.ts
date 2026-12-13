import { describe, expect, it, vi } from "vitest";
import { asCard, cardListeners, pageHearsCard, statLine } from "./cardData";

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

describe("asCard", () => {
  it("keeps a kind's note and link label, trimmed and clipped", () => {
    const r = asCard(card({ note: "  Suggestion — nothing changes until an admin applies it. ", cta: "Review and apply" }));
    expect(r).toMatchObject({ note: "Suggestion — nothing changes until an admin applies it.", cta: "Review and apply" });
    const long = asCard(card({ note: "n".repeat(500), cta: "c".repeat(500) }));
    expect(long?.note).toHaveLength(160);
    expect(long?.cta).toHaveLength(40);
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
