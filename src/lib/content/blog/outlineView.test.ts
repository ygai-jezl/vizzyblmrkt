import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { BlogOutlineSchema, OUTLINE_FORMATS, type BlogOutline } from "@/lib/types/contentPlan";
import { OWN_NOTE, type EvidenceItem } from "./outlineEvidence";
import * as view from "./outlineView";
import { changedOutline, editOf, OUTLINE_FORMAT_OPTIONS, OUTLINE_NOT_MADE, OutlineEditSchema, outlineBadge, outlineError, outlineMissing, outlineQuestion, sectionChips } from "./outlineView";

/** The outline box's words, for a made up bakery's article on sourdough. */

const outline = (over: Record<string, unknown> = {}): BlogOutline =>
  BlogOutlineSchema.parse({ question: "Is a cold proof worth it?", answer: "It is.", format: "how_to", sections: [{ heading: "One" }, { heading: "Two" }, { heading: "Three" }], at: "2026-12-24T10:00:00.000Z", ...over });
const items: EvidenceItem[] = [
  { kind: "source", ref: "https://bread.example.org/a", name: "Bread", text: "x" },
  { kind: "source", ref: "https://bread.example.org/b", name: "Bread", text: "x" },
  { kind: "proof", ref: "p1", name: "", text: "x" },
  { kind: "note", ref: OWN_NOTE, name: "", text: "x" },
];

describe("the outline's words", () => {
  it("the badge says the format, how many sections and who it is from", () => {
    expect(outlineBadge({ outline: outline(), researchedAt: null })).toBe("How to · 3 sections · made after research");
    expect(outlineBadge({ outline: outline(), researchedAt: "2026-12-24T11:00:00.000Z" })).toBe("How to · 3 sections · made before the last research");
    expect(outlineBadge({ outline: outline({ format: "other", by: "person" }), researchedAt: "2026-12-24T11:00:00.000Z" })).toBe("3 sections · changed by your team");
    expect(outlineBadge({ researchedAt: null })).toBe("");
  });

  it("the question shows only when it isn't the article's own", () => {
    expect(outlineQuestion({ outline: outline(), primaryQuestion: "is a cold proof worth it" })).toBe("");
    expect(outlineQuestion({ outline: outline(), primaryQuestion: "How long to proof?" })).toBe("Is a cold proof worth it?");
    expect(outlineQuestion({ outline: outline({ question: "" }), primaryQuestion: "How long to proof?" })).toBe("");
  });

  it("the chips count what still backs the section", () => {
    const evidence = [
      { kind: "source" as const, ref: "https://bread.example.org/a" },
      { kind: "source" as const, ref: "https://bread.example.org/b" },
      { kind: "source" as const, ref: "https://gone.example.org/c" },
      { kind: "proof" as const, ref: "p1" },
      { kind: "note" as const, ref: OWN_NOTE },
    ];
    expect(sectionChips({ evidence, missing: "Loaves a day" }, items)).toEqual([{ label: "2 sources" }, { label: "Your proof" }, { label: "What you've seen" }, { label: "Missing figure", missing: true }]);
    expect(sectionChips({ evidence: evidence.slice(2, 3), missing: " " }, items)).toEqual([]);
  });

  it("what would make it stronger never says the article waits for it", () => {
    expect(outlineMissing(outline({ missing: ["Loaves a day."] }))).toBe("Loaves a day. YouGrow writes the article without it.");
    expect(outlineMissing(outline({ missing: ["Loaves a day", "Waste a week"] }))).toBe("Loaves a day; Waste a week. YouGrow writes the article without them.");
    expect(outlineMissing(outline())).toBe("");
  });

  it("an error it doesn't know gets the plain line", () => {
    expect(outlineError("rate_limited", OUTLINE_NOT_MADE)).toMatch(/few minutes/);
    for (const odd of [undefined, "", "toString", "not_made"]) expect(outlineError(odd, OUTLINE_NOT_MADE)).toBe(OUTLINE_NOT_MADE);
  });

  it("every line keeps to house style, and every format has a name", () => {
    const lines = (Object.values(view) as unknown[]).filter((v): v is string => typeof v === "string");
    expect(lines.length).toBeGreaterThan(10);
    for (const line of [...lines, ...["autopilot_running", "review_running", "rate_limited", "not_included", "no_outline", "invalid_input"].map((e) => outlineError(e, "")), outlineBadge({ outline: outline(), researchedAt: null })]) {
      expect(line).not.toBe("");
      expect(dashesIn(line)).toEqual([]);
      expect(aiTellsIn(line)).toEqual([]);
    }
    expect(OUTLINE_FORMAT_OPTIONS.map((f) => f.value)).toEqual([...OUTLINE_FORMATS]);
    expect(OUTLINE_FORMAT_OPTIONS.every((f) => f.label)).toBe(true);
  });
});

describe("a person's change", () => {
  it("starts from the stored outline and comes back whole", () => {
    const stored = outline();
    expect(OutlineEditSchema.parse(editOf(stored))).toEqual(editOf(stored));
  });

  it("is theirs, keeps evidence the brief or the stored outline has, and the missing figures as they were", () => {
    const old = { kind: "note" as const, ref: "bn_answer01" };
    const stored = outline({ sections: [{ heading: "One", evidence: [old] }, { heading: "Two" }], missing: ["Loaves a day"] });
    const edit = { ...editOf(stored), answer: "Only for some.", sections: [{ heading: "Two", claim: "", evidence: [{ kind: "proof" as const, ref: "p1" }, { kind: "proof" as const, ref: "nowhere" }], missing: "" }, editOf(stored).sections[0]!] };
    expect(changedOutline(edit, stored, items, "2026-12-25T10:00:00.000Z")).toMatchObject({
      answer: "Only for some.",
      by: "person",
      at: "2026-12-25T10:00:00.000Z",
      missing: ["Loaves a day"],
      sections: [{ heading: "Two", evidence: [{ kind: "proof", ref: "p1" }] }, { heading: "One", evidence: [old] }],
    });
  });

  it("a person's change keeps which skills it was planned with", () => {
    const skills = { from: "0123456789ab", skillIds: ["bs_0123456789abcdefghij"], used: [{ skillId: "bs_0123456789abcdefghij", version: 2 }] };
    const stored = outline({ skills });
    expect(stored.skills).toEqual(skills);
    expect(changedOutline({ ...editOf(stored), answer: "Only for some." }, stored, items, "2026-12-25T10:00:00.000Z").skills).toEqual(skills);
    expect(changedOutline(editOf(outline()), outline(), items, "2026-12-25T10:00:00.000Z")).not.toHaveProperty("skills");
  });
});
