import { describe, expect, it } from "vitest";
import { newRelease } from "./brand";
import { wrenfold } from "./testing/wrenfold";
import { around, dayInLead, dayWords, leadOf, releaseBody, releaseDraft, releaseMarkdown, releaseToFind } from "./text";
import { RELEASE_GAPS } from "./words";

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
    // One the message catalog isn't in has them too (lines.test.ts).
    expect(releaseMarkdown(wrenfold({ language: "pl" }))).toContain("## O firmie Wrenfold Cycles");
    expect(dayWords("2027-02-03", "pl")).toBe("3 lutego 2027");
    // A day that ends with a full stop of its own shares the one that ends the line.
    expect(["ru", "uk"].map(lead)).toEqual(["HEXLEY, 3 февраля 2027 г.", "HEXLEY, 3 лютого 2027 р."]);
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
    const typed = ["2027. The year", "1) One", "# One", "- Two", "> Three", "---", "<script>alert(1)</script>", "#1 in Hexley", "-5 degrees"];
    const shown = releaseMarkdown(wrenfold({ blocks: typed.map((text, i) => ({ kind: "words" as const, id: `w${i}`, text })) })).split("\n\n").slice(2, 11);
    expect(shown).toEqual(["2027\\. The year", "1\\) One", "\\# One", "\\- Two", "\\> Three", "\\---", "\\<script>alert(1)\\</script>", "#1 in Hexley", "-5 degrees"]);
  });

  it("shows a star, a low line or a code mark as it was typed, and never touches an address", () => {
    const line = (text: string) => releaseMarkdown(wrenfold({ blocks: [{ kind: "words", id: "w", text }] })).split("\n\n")[2];
    expect(line("From £35*. *Parts cost extra.")).toBe("From £35\\*. *Parts cost extra.");
    expect(line("It is on C:\\_old")).toBe("It is on C:\\\\_old");
    expect(line("A _very_ good `day`, 5 * 3, snake_case, AT&T and &copy;")).toBe("A _very\\_ good \\`day\\`, 5 * 3, snake_case, AT&T and \\&copy;");
    expect(line("See https://wrenfold.example/a_b_ or [our *van*](https://wrenfold.example/c_d_).")).toBe("See https://wrenfold.example/a_b\\_ or [our *van\\*](https://wrenfold.example/c_d_).");
    expect([line("[Wrenfold](wrenfold.example)"), line("[1]: a note")]).toEqual(["[Wrenfold\\](wrenfold.example)", "\\[1]: a note"]);
    expect(releaseMarkdown(wrenfold({ headline: "Why C #" }))).toMatch(/^# Why C \\#\n/);
  });

  it("can be drawn part by part, with the same words round the brand's in every language", () => {
    expect(around("en", "said")).toEqual(["", "person", ", ", "role", ""]);
    expect(around("ja", "said")).toEqual(["", "role", " ", "person", ""]);
    expect(around("de", "quote")).toEqual(["„", "words", "“"]);
    for (const language of ["en", "fr", "ja", "ar", "pl", "ru", "zh"]) {
      const parts: Record<string, string> = { place: "HEXLEY", date: dayInLead("2027-02-03", language) };
      expect(around(language, "lead").map((piece, i) => (i % 2 ? parts[piece] : piece)).join("")).toBe(leadOf({ place: "Hexley", date: "2027-02-03", language }));
    }
  });
});

describe("the text search, Review and Vizzy read", () => {
  it("says which quotes nobody has agreed to, so none is taken as said", () => {
    expect(releaseBody(unticked())).toContain("Suggested quote, not agreed yet:\n\n> “People told us");
    expect(releaseBody(wrenfold())).toBe(releaseMarkdown(wrenfold()));
  });

  it("is empty until something is written", () => {
    const blank = newRelease({ company: "Wrenfold Cycles", language: "en" }, "Since 2009.");
    expect([releaseBody(blank), releaseDraft(blank), releaseToFind(blank)]).toEqual(["", "", ""]);
  });

  it("is found by no words that nobody is known to have said", () => {
    expect(releaseToFind(wrenfold())).toBe(releaseMarkdown(wrenfold()));
    expect(releaseToFind(unticked())).not.toContain("People told us");
    const put = `Ida Marsh said “ride more”. ${RELEASE_GAPS.said}`;
    const everywhere = wrenfold({ headline: put, opening: put, about: put, blocks: [{ kind: "words", id: "w1", text: put }, { kind: "words", id: "w2", text: "The van is red." }] });
    expect(releaseToFind(everywhere)).not.toContain("ride more");
    expect(releaseToFind(everywhere)).toContain("The van is red.");
    for (const part of [{ headline: put }, { opening: put }, { about: put }]) expect(releaseToFind(wrenfold(part)), Object.keys(part)[0]).not.toContain("ride more");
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
