import { describe, expect, it } from "vitest";
import { newRelease } from "./brand";
import { wrenfold } from "./testing/wrenfold";
import { dayWords, leadOf, releaseBody, releaseDraft, releaseMarkdown } from "./text";

const [quote] = wrenfold().blocks;
const unticked = (over: object = {}) => wrenfold({ blocks: [{ ...quote!, agreed: null, ...over } as never] });

describe("how a release reads", () => {
  it("is its parts in order, word for word", () => {
    expect(releaseMarkdown(wrenfold())).toBe(
      [
        "# Wrenfold Cycles Sends a Repair Van to Villages With No Bike Shop",
        "HEXLEY, 3 February 2027. From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop. A service costs £35 and is done while you wait.",
        "> “People told us they'd stopped riding because a puncture meant a day out. So we're coming to them.”\n>\n> Ida Marsh, founder",
        "Riders can see when the van is near them at https://wrenfold.example.",
        "## About Wrenfold Cycles",
        "Wrenfold Cycles has mended bikes in Hexley since 2009.",
      ].join("\n\n"),
    );
  });

  it("has its fixed words, its day and its quote marks in the language it is written in", () => {
    const lead = (language: string) => leadOf({ place: "Hexley", date: "2027-02-03", language });
    expect(["en", "en-US", "de", "fr", "es", "ja"].map(lead)).toEqual([
      "HEXLEY, 3 February 2027.",
      "HEXLEY, February 3, 2027.",
      "HEXLEY, 3. Februar 2027.",
      "HEXLEY, le 3 février 2027.",
      "HEXLEY, 3 de febrero de 2027.",
      "HEXLEY、2027年2月3日。",
    ]);
    expect(releaseMarkdown(wrenfold({ language: "de" }))).toContain("> „People told us");
    expect(releaseMarkdown(wrenfold({ language: "de" }))).toContain("## Über Wrenfold Cycles");
    // A language with no fixed words of its own takes the English ones, and its own day.
    expect(releaseMarkdown(wrenfold({ language: "pl" }))).toContain("## About Wrenfold Cycles");
    expect(dayWords("2027-02-03", "pl")).toBe("3 lutego 2027");
  });

  it("shows what is missing where it is missing", () => {
    const blank = { ...newRelease({ company: "Wrenfold Cycles", language: "en" }), opening: "", headline: "A van" };
    expect(releaseMarkdown(blank)).toBe("# A van\n\n[Add the place], [Add the date]. [Write the first paragraph]");
    expect(releaseMarkdown(unticked({ person: "", words: "" }))).toContain("> “[Write this quote, or take it out]”\n>\n> [Add who said this], founder");
  });

  it("starts a paragraph at each new line, and takes the quote marks somebody typed round a quote", () => {
    const text = releaseMarkdown(wrenfold({ opening: "One.\n\nTwo.\nThree.", blocks: [{ ...quote!, words: '"So we\'re coming\nto them."' } as never] }));
    expect(text).toContain("2027. One.\n\nTwo.\n\nThree.");
    expect(text).toContain("> “So we're coming to them.”");
    // Two quotes side by side are somebody's own words, not marks round the whole.
    expect(releaseMarkdown(wrenfold({ blocks: [{ ...quote!, words: '"Go" and "stop"' } as never] }))).toContain('> “"Go" and "stop"”');
  });

  it("lets nothing typed become a heading, a list or code", () => {
    const typed = ["2027. The year", "# One", "- Two", "> Three", "---", "<script>alert(1)</script>", "#1 in Hexley", "-5 degrees"];
    const shown = releaseMarkdown(wrenfold({ blocks: typed.map((text, i) => ({ kind: "words" as const, id: `w${i}`, text })) })).split("\n\n").slice(2, 10);
    expect(shown).toEqual(["2027\\. The year", "\\# One", "\\- Two", "\\> Three", "\\---", "\\<script>alert(1)\\</script>", "#1 in Hexley", "-5 degrees"]);
  });
});

describe("the text search, Review and Vizzy read", () => {
  it("says which quotes nobody has agreed to, so none is taken as said", () => {
    expect(releaseBody(unticked())).toContain("Suggested quote, not agreed yet:\n\n> “People told us");
    expect(releaseBody(wrenfold())).toBe(releaseMarkdown(wrenfold()));
  });

  it("is empty until something is written", () => {
    const blank = newRelease({ company: "Wrenfold Cycles", language: "en" }, "Since 2009.");
    expect([releaseBody(blank), releaseDraft(blank)]).toEqual(["", ""]);
  });
});

describe("the text an AI's draft and the approved one are compared as", () => {
  it("is the writing alone: no place, no day, and nothing of who agreed", () => {
    const draft = wrenfold({ place: "", date: "", blocks: [{ ...quote!, agreed: null } as never, ...wrenfold().blocks.slice(1)] });
    expect(releaseDraft(draft)).toBe(releaseDraft(wrenfold()));
    expect(releaseDraft(draft)).toContain("\n\nFrom Monday, a repair van");
    expect(releaseDraft(draft)).not.toMatch(/HEXLEY|2027|Suggested/);
    expect(releaseDraft({ ...draft, opening: "- Two vans." })).not.toBe(releaseDraft(draft));
  });
});
