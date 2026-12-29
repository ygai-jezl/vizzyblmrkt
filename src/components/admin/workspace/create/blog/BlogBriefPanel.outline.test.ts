import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { textMark } from "@/lib/content/blog/brief";
import { OUTLINE_CHANGE, OUTLINE_EMPTY, OUTLINE_HELD, OUTLINE_MADE, OUTLINE_MAKE, OUTLINE_MAKE_AGAIN, OUTLINE_MAKING, OUTLINE_REPLACES, OUTLINE_SAVED, OUTLINE_SKILL_CHANGED, OUTLINE_SKILL_REFUSED, OUTLINE_STALE, OUTLINE_WRITE } from "@/lib/content/blog/outlineView";
import { BlogBriefSchema, type BlogBrief } from "@/lib/types/contentPlan";
import { BlogBriefPanel } from "./BlogBriefPanel";
import type { BlogHubControls, OutlineControls } from "./types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/" }));

/** Made up: the outline of a clinic's article on cancelled slots. */
const PROOF = "Our clinics filled 7 of 10 cancelled slots the same day.";
const STUDY = "https://research.example.org/waiting-lists";
const outline = {
  question: "Do waiting lists fill slots faster than reminders save them?",
  answer: "A waiting list fills a slot faster than a reminder saves one.",
  format: "comparison",
  sections: [
    { heading: "Why slots stay empty", claim: "Nobody hears about them in time.", evidence: [{ kind: "source", ref: STUDY }] },
    { heading: "Reminders against lists", claim: "A list acts after the gap.", evidence: [{ kind: "proof", ref: textMark(PROOF) }], missing: "Slots filled in a day" },
  ],
  missing: ["No-shows before and after"],
  at: "2026-12-24T10:00:00.000Z",
};
const briefWith = (over: Record<string, unknown> | null = {}): BlogBrief =>
  BlogBriefSchema.parse({
    primaryQuestion: "How fast do cancelled slots get filled?",
    sources: [{ url: STUDY, title: "Waiting lists", fact: "A list fills a slot in a day.", status: "verified" }],
    researchedAt: "2026-12-24T09:00:00.000Z",
    ...(over ? { outline: { ...outline, ...over } } : {}),
  });
const outlined = (over: Partial<OutlineControls> = {}): OutlineControls => ({ proofAssets: [PROOF], onMake: vi.fn(), onSave: vi.fn(async () => null), onWrite: vi.fn(), ...over });
const html = (over: Partial<BlogHubControls> = {}) => {
  const controls: BlogHubControls = { brief: briefWith(), onBriefChange: vi.fn(), onResearch: vi.fn(), onCheckFacts: vi.fn(), busy: null, note: null, noteFor: "research", pageUrl: null, brandName: "Acme Clinics", logoUrl: null, outline: outlined(), ...over };
  return renderToStaticMarkup(createElement(BlogBriefPanel, { controls }));
};
/** The markup's text is escaped; the words are compared as they are read. */
const words = (s: string) => s.replace(/'/g, "&#x27;");

describe("The outline in the article's brief (CREATE_BLOG_OUTLINE_ENABLED)", () => {
  it("is hidden while it is off, even when the brief holds one", () => {
    const out = html({ outline: undefined });
    expect(out).not.toContain('aria-label="The outline"');
    expect(out).not.toContain("Why slots stay empty");
  });

  it("shows what the article argues, section by section, with what backs each one and what is missing", () => {
    const out = html();
    expect(out).toContain('aria-label="The outline"');
    expect(out).toContain("Comparison · 2 sections · made after research");
    expect(out).toContain("Question:</b> Do waiting lists fill slots faster");
    expect(out).toContain("Argues:</b> A waiting list fills a slot faster than a reminder saves one.");
    for (const word of ["Why slots stay empty", "Nobody hears about them in time.", ">1 source<", ">Your proof<", ">Missing figure<"]) expect(out).toContain(word);
    expect(out).toContain("Would make it stronger:</b> No-shows before and after. YouGrow writes the article without it.");
    for (const button of [OUTLINE_WRITE, OUTLINE_CHANGE, OUTLINE_MAKE_AGAIN]) expect(out).toContain(button);
    expect(out).not.toContain(words(OUTLINE_REPLACES));
  });

  it("leaves the question out when it is the article's own", () => {
    expect(html({ brief: briefWith({ question: "How fast do cancelled slots get filled" }) })).not.toContain("Question:</b>");
  });

  it("with none, says what it does and offers to make it", () => {
    const out = html({ brief: briefWith(null) });
    expect(out).toContain(OUTLINE_EMPTY);
    expect(out).toContain(OUTLINE_MAKE);
    for (const button of [OUTLINE_WRITE, OUTLINE_CHANGE]) expect(out).not.toContain(button);
  });

  it("made before the last research, isn't offered to write from; one a person changed still is", () => {
    const old = { at: "2026-12-24T08:00:00.000Z" };
    const stale = html({ brief: briefWith(old) });
    expect(stale).toContain("made before the last research");
    expect(stale).toContain(OUTLINE_STALE);
    expect(stale).not.toContain(OUTLINE_WRITE);
    expect(stale).toContain(OUTLINE_CHANGE);
    const theirs = html({ brief: briefWith({ ...old, by: "person" }) });
    expect(theirs).toContain("changed by your team");
    expect(theirs).toContain(OUTLINE_WRITE);
    expect(theirs).toContain(words(OUTLINE_REPLACES));
    expect(theirs).not.toContain(OUTLINE_STALE);
  });

  it("planned with a skill someone said isn't for the article, says so and isn't offered to write from", () => {
    const skills = { from: "f", skillIds: ["bs_1", "bs_3"], used: [{ skillId: "bs_1", version: 1 }] };
    const refused = html({ brief: briefWith({ skills }), outline: outlined({ skills: { not: ["bs_1"] } }) });
    expect(refused).toContain(words(OUTLINE_SKILL_REFUSED));
    expect(refused).toContain("made after research");
    expect(refused).not.toContain(OUTLINE_STALE);
    expect(refused).not.toContain(OUTLINE_WRITE);
    // bs_3 was picked too but left out as too long, so the outline has nothing of it.
    for (const fine of [html({ brief: briefWith({ skills }), outline: outlined({ skills: { not: ["bs_3"] } }) }), html({ brief: briefWith({ skills }), outline: outlined({ skills: { not: ["bs_2"], changed: "2026-01-01T00:00:00.000Z" } }) }), html({ brief: briefWith({ skills }) }), html({ brief: briefWith({ skills, by: "person" }), outline: outlined({ skills: { not: ["bs_1"] } }) })]) {
      expect(fine).not.toContain(words(OUTLINE_SKILL_REFUSED));
      expect(fine).toContain(OUTLINE_WRITE);
    }
  });

  it("planned with a skill that has changed since, says so and isn't offered to write from; the one made next is", () => {
    const at = "2026-12-24T10:00:00.000Z";
    const changed = html({ brief: briefWith({ at }), outline: outlined({ skills: { changed: at } }) });
    expect(changed).toContain(words(OUTLINE_SKILL_CHANGED));
    expect(changed).not.toContain(OUTLINE_WRITE);
    for (const fine of [html({ brief: briefWith({ at: "2026-12-24T10:05:00.000Z" }), outline: outlined({ skills: { changed: at } }) }), html({ brief: briefWith({ at, by: "person" }), outline: outlined({ skills: { changed: at } }) })]) {
      expect(fine).not.toContain(words(OUTLINE_SKILL_CHANGED));
      expect(fine).toContain(OUTLINE_WRITE);
    }
  });

  it("is only shown while the autopilot or a refresh review works on the article", () => {
    const out = html({ outline: outlined({ held: true }) });
    expect(out).toContain("Why slots stay empty");
    expect(out).toContain(OUTLINE_HELD);
    for (const button of [OUTLINE_WRITE, OUTLINE_CHANGE, OUTLINE_MAKE_AGAIN]) expect(out).not.toContain(button);
  });

  it("says it is being made, then how that went, beside its own buttons", () => {
    expect(html({ busy: "outline", note: OUTLINE_MAKING, noteFor: "outline" })).toContain(OUTLINE_MAKING);
    expect(html({ note: OUTLINE_MADE, noteFor: "outline" })).toContain(OUTLINE_MADE);
    expect(html({ note: OUTLINE_SAVED, noteFor: "outline" })).toContain(OUTLINE_SAVED);
    // Locked while the article is written: a change made now would not be in what it reads.
    expect(html({ busy: "write" })).toMatch(/<fieldset disabled="" aria-label="Blog brief"/);
    expect(html({ note: "Found 6 questions.", noteFor: "research" }).match(/Found 6 questions\./g)).toHaveLength(1);
  });
});
