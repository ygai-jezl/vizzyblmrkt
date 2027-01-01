import { z } from "zod";
import { FORMAT_LABEL } from "@/lib/competitors/view";
import { OUTLINE_FORMATS, OutlineEvidenceSchema, type BlogBrief, type BlogOutline, type BlogOutlineSection } from "@/lib/types/contentPlan";
import { textKey } from "./brief";
import { keptEvidence, outlineIsOld, type EvidenceItem } from "./outlineEvidence";

/**
 * An article's outline (CREATE_BLOG_OUTLINE_ENABLED) in words, for the box on the brief, and what a
 * person's change to it may hold. Pure and client-safe: the box and the outline route share it.
 */

export const OUTLINE_TITLE = "The outline";
export const OUTLINE_EMPTY = "It plans the article before it is written: what it argues, section by section, and what backs each one. Generate makes one first when there is none.";
export const OUTLINE_STALE = "Research has run since this was made, so the next draft makes a new one first. Change it to keep it.";
/** The same, when a skill it was planned with has changed or been turned off (BRAND_SKILLS_WRITERS_ENABLED). */
export const OUTLINE_SKILL_CHANGED = "A skill this was planned with has changed or been turned off, so the next draft makes a new one first. Change it to keep it.";
/** The same, when "Not for this" was pressed on a skill it was planned with (BRAND_SKILLS_WRITERS_ENABLED). */
export const OUTLINE_SKILL_REFUSED = "This was planned with a skill someone said isn't for this article, so the next draft makes a new one first. Change it to keep it.";
export const OUTLINE_MAKE = "Make the outline";
export const OUTLINE_MAKE_AGAIN = "Make it again";
export const OUTLINE_MAKING = "Making the outline…";
export const OUTLINE_CHANGE = "Change it";
export const OUTLINE_WRITE = "Write from this outline";
export const OUTLINE_MADE = "The outline is ready. Write from it, or change it first.";
/** The same, when the brand's own ideas couldn't be read (IDEA_OFFER_ENABLED). */
export const OUTLINE_WITHOUT_IDEAS = "The outline is ready, but your ideas couldn't be read just now. It was made without what they are, what they cost and which claims have no proof yet. Make it again in a minute, or check those yourself.";
/** Once a person's change to it is kept. */
export const OUTLINE_SAVED = "Your changes are saved. The next draft is written from them.";
export const OUTLINE_PLANNING = "Planning the article, then writing it…";
export const OUTLINE_HELD = "It can change once the work running on this article finishes.";
/** Beside Make it again on one a person changed: their words go with it. */
export const OUTLINE_REPLACES = "Make it again replaces your team's changes.";
/** Under the edit form while it can't be saved. */
export const OUTLINE_NEEDS = "Keep at least 2 sections, each with a heading.";

export const MIN_OUTLINE_SECTIONS = 2;
export const MAX_OUTLINE_SECTIONS = 9;

/** What went wrong, by the route's error. */
const ERRORS: Record<string, string> = {
  autopilot_running: "The autopilot is writing this article. Its outline can change once it finishes.",
  review_running: "A refresh review is reading this article. Try again once it finishes.",
  rate_limited: "That's a lot of outlines in a short time. Try again in a few minutes.",
  not_included: "Outlines aren't part of this brand's plan.",
  no_outline: "This article has no outline any more. Reload the page.",
  invalid_input: OUTLINE_NEEDS,
};
export const OUTLINE_NOT_MADE = "The outline couldn't be made just now. Try again in a minute.";
export const OUTLINE_NOT_SAVED = "Your changes weren't saved. Try again in a minute.";
/** The line for an error the route gave, or `otherwise`. */
export function outlineError(error: string | undefined, otherwise: string): string {
  return (error && Object.prototype.hasOwnProperty.call(ERRORS, error) && ERRORS[error]) || otherwise;
}

/** The formats a person can pick, in the list's order, with their names. */
export const OUTLINE_FORMAT_OPTIONS = OUTLINE_FORMATS.map((value) => ({ value, label: FORMAT_LABEL[value] }));

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Comparison · 5 sections · made after research". */
export function outlineBadge(brief: Pick<BlogBrief, "outline" | "researchedAt">): string {
  const o = brief.outline;
  if (!o) return "";
  const made = o.by === "person" ? "changed by your team" : outlineIsOld(brief) ? "made before the last research" : "made after research";
  return [o.format === "other" ? "" : FORMAT_LABEL[o.format], plural(o.sections.length, "section", "sections"), made].filter(Boolean).join(" · ");
}

/** The question it argues, only when it isn't the article's own: the box shows that one already. */
export function outlineQuestion(brief: Pick<BlogBrief, "outline" | "primaryQuestion">): string {
  const q = brief.outline?.question.trim() ?? "";
  return textKey(q) && textKey(q) !== textKey(brief.primaryQuestion) ? q : "";
}

export interface SectionChip {
  label: string;
  /** A figure that isn't there yet. */
  missing?: boolean;
}

/** What backs a section, counted from what is still on the brief, and whether a figure is missing. */
export function sectionChips(section: Pick<BlogOutlineSection, "evidence" | "missing">, items: readonly EvidenceItem[]): SectionChip[] {
  const kept = keptEvidence(section.evidence, items);
  const sources = kept.filter((e) => e.kind === "source").length;
  return [
    ...(sources ? [{ label: plural(sources, "source", "sources") }] : []),
    ...(kept.some((e) => e.kind === "proof") ? [{ label: "Your proof" }] : []),
    ...(kept.some((e) => e.kind === "figure") ? [{ label: "Your figure" }] : []),
    ...(kept.some((e) => e.kind === "note") ? [{ label: "What you've seen" }] : []),
    ...(section.missing.trim() ? [{ label: "Missing figure", missing: true }] : []),
  ];
}

/** "No-shows before and after; Slots filled in a day. YouGrow writes the article without them.", or "". */
export function outlineMissing(outline: Pick<BlogOutline, "missing">): string {
  const missing = outline.missing.map((m) => m.trim().replace(/[.;]+$/, "")).filter(Boolean);
  return missing.length ? `${missing.join("; ")}. YouGrow writes the article without ${missing.length === 1 ? "it" : "them"}.` : "";
}

/** What a person's change may hold. The format is one from the list, never read as Other, so a mistake is refused. */
export const OutlineEditSchema = z.object({
  question: z.string().trim().max(300).default(""),
  answer: z.string().trim().max(240).default(""),
  format: z.enum(OUTLINE_FORMATS),
  sections: z
    .array(
      z.object({
        heading: z.string().trim().min(1).max(120),
        claim: z.string().trim().max(240).default(""),
        evidence: z.array(OutlineEvidenceSchema).max(4).default([]),
        missing: z.string().trim().max(160).default(""),
      }),
    )
    .min(MIN_OUTLINE_SECTIONS)
    .max(MAX_OUTLINE_SECTIONS),
});
export type OutlineEdit = z.infer<typeof OutlineEditSchema>;

/** The stored outline as the edit form starts from it. */
export function editOf(o: BlogOutline): OutlineEdit {
  return { question: o.question, answer: o.answer, format: o.format, sections: o.sections.map((s) => ({ ...s, evidence: [...s.evidence] })) };
}

/**
 * A person's change as the outline to keep: theirs from now on. Evidence that is neither on the
 * brief nor on the stored outline is dropped, whoever sent it, and the figures that would make the
 * article stronger and the skills it was planned with stay as they were.
 */
export function changedOutline(edit: OutlineEdit, stored: BlogOutline, items: readonly EvidenceItem[], at: string): BlogOutline {
  const known = [...items, ...stored.sections.flatMap((s) => s.evidence.map((e) => ({ ...e, name: "", text: "" })))];
  return {
    ...edit,
    sections: edit.sections.map((s) => ({ ...s, evidence: keptEvidence(s.evidence, known) })),
    missing: stored.missing,
    ...(stored.skills ? { skills: stored.skills } : {}),
    by: "person",
    at,
  };
}
