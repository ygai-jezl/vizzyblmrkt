import { describe, expect, it } from "vitest";
import { block, NOW, slide } from "./testing/fixtures";
import { capLeftOutWords, deckPlaces, withoutCapParts } from "./capPlaces";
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
    // Nothing matched, nothing changes.
    expect(withoutCapParts([s], new Set())).toEqual([s]);
    expect([...hit].map(capLeftOutWords)).toEqual([
      "Slide 1: YouGrow left out the headline, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out a point, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out the comparison, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out a team line, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out the speaker notes, as a number there matches a figure in your cap table.",
      "Slide 1: YouGrow left out a number block, as a number there matches a figure in your cap table.",
    ]);
  });
});
