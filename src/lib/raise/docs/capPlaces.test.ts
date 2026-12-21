import { describe, expect, it } from "vitest";
import { block, NOW, slide } from "./testing/fixtures";
import { capLeftOutWords, capPartsWithBlocks, deckPlaces, withoutCapParts } from "./capPlaces";
import { renderText } from "./text";
import { SECTION_LABEL } from "./words";

// The places of a deck for the cap table match, and a draft with the matched parts left out. Pure.
const ai = { headline: "Valued at $19.9M", points: ["Kept", "Raised at $19.9M"], notes: "Our post money is $19.9M.", at: NOW.toISOString(), prompt: "raise.deck_draft@4" };
const s = slide({
  section: "traction",
  headline: "Valued at $19.9M",
  points: ["Kept", "Raised at $19.9M"],
  compare: { leftTitle: "Us", rightTitle: "Them", rows: [{ left: "$19.9M", right: "Less" }] },
  people: [{ name: "Ana", role: "Founder", line: "Kept" }, { name: "Bo", role: "Advisor", line: "Owns 10,240,000 shares" }],
  blocks: [block({ id: "mb_aaaaaaaa" }), block({ id: "mb_bbbbbbbb", value: 19_850_000, unit: "money", currency: "USD" })],
  notes: "Our post money is $19.9M.",
  ai,
});

describe("a deck's cap places", () => {
  it("keys each place by its slide and part, so a part keeps what it held when slides move", () => {
    const places = deckPlaces([s], "Acme");
    expect(places.map((p) => [p.where, p.key])).toEqual([
      ["title", undefined],
      ["slides.1.headline", `${s.id}.headline`],
      ["slides.1.points.1", `${s.id}.points`],
      ["slides.1.points.2", `${s.id}.points`],
      ["slides.1.compare", `${s.id}.compare`],
      ["slides.1.people.1", `${s.id}.people`],
      ["slides.1.people.2", `${s.id}.people`],
      ["slides.1.notes", `${s.id}.notes`],
      ["slides.1.blocks.1", `${s.id}.mb_aaaaaaaa`],
      ["slides.1.blocks.2", `${s.id}.mb_bbbbbbbb`],
    ]);
  });

  it("leaves out each matched part of a draft, and its AI original follows", () => {
    const hit = new Set(["slides.1.headline", "slides.1.points.2", "slides.1.compare", "slides.1.people.2", "slides.1.notes", "slides.1.blocks.2"]);
    const [out] = withoutCapParts([s], hit);
    expect(out).toMatchObject({ headline: SECTION_LABEL.traction, points: ["Kept"], notes: "", people: [{ name: "Ana" }], blocks: [{ id: "mb_aaaaaaaa" }] });
    expect(out!.compare).toBeUndefined();
    expect(out!.ai).toEqual({ ...ai, headline: SECTION_LABEL.traction, points: ["Kept"], notes: "" });
    expect(JSON.stringify(out)).not.toMatch(/19\.9|10,240,000|19850000/);
    expect([...hit].map((w) => capLeftOutWords(w, { slides: [out!] }))).toEqual([
      "Slide 1: YouGrow put Traction in place of the headline, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out a point, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out the comparison, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out a team line, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out the speaker notes, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out a number block, as a number there matches a figure in your cap table.",
    ]);
    // Nothing matched, nothing changes.
    expect(withoutCapParts([s], new Set())).toEqual([s]);
  });

  it("takes away a part that shows a matched block through its token, so no token is left naming a block taken away", () => {
    const t = slide({
      section: "traction",
      headline: "Valued at {{mb_bbbbbbbb}} after the round",
      points: ["Kept", "We closed at {{mb_bbbbbbbb}}", "{{mb_aaaaaaaa}} sign-ups"],
      compare: { leftTitle: "Us", rightTitle: "Them", rows: [{ left: "{{mb_bbbbbbbb}}", right: "Less" }] },
      notes: "Say {{mb_bbbbbbbb:period}} slowly.",
      blocks: [block({ id: "mb_aaaaaaaa" }), block({ id: "mb_bbbbbbbb", value: 19_850_000, unit: "money", currency: "USD" })],
    });
    const wheres = capPartsWithBlocks([t], new Set(["slides.1.blocks.2"]));
    expect([...wheres].sort()).toEqual(["slides.1.blocks.2", "slides.1.compare", "slides.1.headline", "slides.1.notes", "slides.1.points.2"]);
    const [out] = withoutCapParts([t], new Set(["slides.1.blocks.2"]));
    expect(out).toMatchObject({ headline: SECTION_LABEL.traction, points: ["Kept", "{{mb_aaaaaaaa}} sign-ups"], notes: "", blocks: [{ id: "mb_aaaaaaaa" }] });
    expect(out!.compare).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain("mb_bbbbbbbb");
    expect(renderText(out!.points[1]!, out!.blocks)).not.toMatch(/^ /);
    // A block nothing matched leaves its parts as they are.
    expect([...capPartsWithBlocks([t], new Set(["slides.1.points.1"]))]).toEqual(["slides.1.points.1"]);
  });

  it("changes only the slides and parts that matched, and puts the deck's title on a cover whose headline matched", () => {
    const empty = slide({ section: "problem", headline: "Clinics lose hours", points: ["Kept"], notes: "Kept", ai: { ...ai, headline: "", points: ["Kept"], notes: "Kept" } });
    const cover = slide({ section: "cover", headline: "Acme at $19.9M", points: [], notes: "", ai: { ...ai, headline: "Acme at $19.9M", points: [], notes: "" } });
    const [a, b, c] = withoutCapParts([empty, s, cover], new Set(["slides.2.points.2", "slides.3.headline"]), "Acme");
    expect(a).toBe(empty);
    // A point matched: the AI original's headline and notes are as they were, only the point goes.
    expect(b!.ai).toEqual({ ...ai, points: ["Kept"] });
    expect(b!.headline).toBe(s.headline);
    expect(c!.headline).toBe("Acme");
    expect(c!.ai!.headline).toBe("Acme");
    expect(capLeftOutWords("slides.3.headline", { slides: [a!, b!, c!] })).toBe("Slide 3: YouGrow put Acme in place of the headline, as a number there matches a figure in your cap table.");
    // For someone who can't read the cap table nothing was compared, so no match is claimed, and the step is theirs.
    expect(capLeftOutWords("slides.3.points.1", {}, true)).toBe("Slide 3: YouGrow left out a point, as only someone who can read your cap table can have a number there checked. Ask an admin to add it.");
    expect(capLeftOutWords("title", { title: "Investor deck" })).toBe("YouGrow called the deck Investor deck in place of its title, as a number there matches a figure in your cap table.");
    expect(capLeftOutWords("title")).toBe("YouGrow left out the title, as a number there matches a figure in your cap table.");
  });
});
