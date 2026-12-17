import type { CapPlace } from "@/lib/raise/capTableMatch";
import { stripTokens } from "./text";
import type { Slide } from "./types";
import { SECTION_LABEL } from "./words";

/**
 * A deck's places for the cap table match (capTableMatch.ts): each slide's headline, points, compare
 * cells, people lines and notes, and each number's words (its name, where it came from, the words it
 * was typed from) with its value and chart, named as Vizzy's issues name them. Each place's key is
 * its slide's id and part (a block's id), so what a slide held before goes with it when slides move.
 * Tokens are taken out of the words, as a block's figure is checked as its value. Pure.
 */
export function deckPlaces(slides: readonly Slide[], title?: string): CapPlace[] {
  const out: CapPlace[] = title !== undefined ? [{ where: "title", text: title }] : [];
  slides.forEach((s, i) => {
    const at = `slides.${i + 1}`;
    out.push({ where: `${at}.headline`, key: `${s.id}.headline`, text: stripTokens(s.headline) });
    s.points.forEach((p, j) => out.push({ where: `${at}.points.${j + 1}`, key: `${s.id}.points`, text: stripTokens(p) }));
    if (s.compare) out.push({ where: `${at}.compare`, key: `${s.id}.compare`, text: [s.compare.leftTitle, s.compare.rightTitle, ...s.compare.rows.flatMap((r) => [stripTokens(r.left), stripTokens(r.right)])].join("\n") });
    (s.people ?? []).forEach((p, j) => out.push({ where: `${at}.people.${j + 1}`, key: `${s.id}.people`, text: `${p.role}\n${p.line}` }));
    out.push({ where: `${at}.notes`, key: `${s.id}.notes`, text: stripTokens(s.notes) });
    s.blocks.forEach((b, j) => {
      const unit = { unit: b.unit, currency: b.currency ?? null };
      out.push({
        where: `${at}.blocks.${j + 1}`,
        key: `${s.id}.${b.id}`,
        text: [b.name, b.noun, b.source.from, b.source.quote, ...(b.series ?? []).map((p) => p.label)].filter(Boolean).join("\n"),
        values: [{ value: b.value, ...unit }, ...(b.series ?? []).map((p) => ({ value: p.value, ...unit }))],
      });
    });
  });
  return out;
}

const PART_WORDS: Record<string, string> = { headline: "the headline", points: "a point", compare: "the comparison", people: "a team line", notes: "the speaker notes", blocks: "a number block" };

/** The warning for a part of a draft left out as it held a cap figure, naming the part, never the figure. */
export function capLeftOutWords(where: string): string {
  const [, n, part] = /^slides\.(\d+)\.([a-z]+)/.exec(where) ?? [];
  if (!n || !part) return "The title matched a figure in your cap table, so it is the brand's name instead.";
  return `Slide ${n}: YouGrow left out ${PART_WORDS[part] ?? "a part"}, as a number there matches a figure in your cap table.`;
}

/**
 * A draft's slides with each part a cap figure matched (deckPlaces' names) left out: a point, a
 * person, a number or the comparison taken away, a headline back to its section's name, the notes
 * emptied. The slide's AI original follows, so the figure is kept nowhere. Pure.
 */
export function withoutCapParts(slides: readonly Slide[], wheres: ReadonlySet<string>): Slide[] {
  return slides.map((s, i) => {
    const at = `slides.${i + 1}`;
    const hit = (part: string) => wheres.has(`${at}.${part}`);
    const headline = hit("headline") ? SECTION_LABEL[s.section] : s.headline;
    const points = s.points.filter((_, j) => !hit(`points.${j + 1}`));
    const notes = hit("notes") ? "" : s.notes;
    const people = s.people?.filter((_, j) => !hit(`people.${j + 1}`));
    const { compare, ...rest } = s;
    return {
      ...rest,
      headline,
      points,
      notes,
      ...(compare && !hit("compare") ? { compare } : {}),
      ...(people ? { people } : {}),
      blocks: s.blocks.filter((_, j) => !hit(`blocks.${j + 1}`)),
      ...(s.ai ? { ai: { ...s.ai, headline, points, notes } } : {}),
    };
  });
}
