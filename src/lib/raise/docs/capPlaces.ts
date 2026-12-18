import type { CapPlace } from "@/lib/raise/capTableMatch";
import { stripTokens, tokenIdsIn } from "./text";
import type { Slide } from "./types";
import { SECTION_LABEL } from "./words";

/**
 * A deck's places for the cap table match (capTableMatch.ts): each slide's headline, points, compare
 * cells, people lines, notes and needs (what is missing, and the tool a person said it lives in), and
 * each number's words (its name, where it came from, the words it was typed from) with its value and
 * chart, named as Vizzy's issues name them. Each place's key is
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
    s.needs.forEach((n, j) => out.push({ where: `${at}.needs.${j + 1}`, key: `${s.id}.needs`, text: [n.text, n.wanted].filter(Boolean).join("\n") }));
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

const PART_WORDS: Record<string, string> = { headline: "the headline", points: "a point", compare: "the comparison", people: "a team line", notes: "the speaker notes", needs: "a need", blocks: "a number block" };

/**
 * The warning for a part of a draft left out as it held a cap figure, naming the part, never the
 * figure: with the draft as it is now, what took the title's or a headline's place. `readersOnly`
 * for a person who can't read the cap table, for whom nothing was compared.
 */
export function capLeftOutWords(where: string, now: { title?: string; slides?: ReadonlyArray<Pick<Slide, "headline">> } = {}, readersOnly = false): string {
  const [, n, part] = /^slides\.(\d+)\.([a-z]+)/.exec(where) ?? [];
  const why = readersOnly ? "as only someone who can read your cap table can have a number there checked. Ask an admin to add it." : "as a number there matches a figure in your cap table.";
  if (!n || !part) return now.title ? `YouGrow called the deck ${now.title} in place of its title, ${why}` : `YouGrow left out the title, ${why}`;
  const headline = part === "headline" ? now.slides?.[Number(n) - 1]?.headline : undefined;
  if (headline) return `Slide ${n}: YouGrow put ${headline} in place of the headline, ${why}`;
  return `Slide ${n}: YouGrow left out ${PART_WORDS[part] ?? "a part"}, ${why}`;
}

/**
 * The parts a cap figure matched (deckPlaces' names), with each part that shows a matched number
 * block's figure through its token (a headline, a point, a comparison cell or the notes naming
 * {{mb_...}}): that part is matched too, so no token is left naming a block taken away. Pure.
 */
export function capPartsWithBlocks(slides: readonly Slide[], wheres: ReadonlySet<string>): Set<string> {
  const out = new Set(wheres);
  slides.forEach((s, i) => {
    const at = `slides.${i + 1}`;
    const gone = new Set(s.blocks.filter((_, j) => wheres.has(`${at}.blocks.${j + 1}`)).map((b) => b.id));
    if (!gone.size) return;
    const names = (text: string) => tokenIdsIn(text).some((id) => gone.has(id));
    if (names(s.headline)) out.add(`${at}.headline`);
    s.points.forEach((p, j) => names(p) && out.add(`${at}.points.${j + 1}`));
    if (s.compare && s.compare.rows.some((r) => names(r.left) || names(r.right))) out.add(`${at}.compare`);
    if (names(s.notes)) out.add(`${at}.notes`);
  });
  return out;
}

/**
 * A draft's slides with each part a cap figure matched (deckPlaces' names, with capPartsWithBlocks) left out: a point, a
 * person, a need, a number or the comparison taken away, a headline back to its section's name (the cover's
 * to the deck's title), the notes emptied. The AI original of each part taken out follows, so the
 * figure is kept nowhere; a slide with no part matched is as it was. Pure.
 */
export function withoutCapParts(slides: readonly Slide[], matched: ReadonlySet<string>, title = ""): Slide[] {
  const wheres = capPartsWithBlocks(slides, matched);
  return slides.map((s, i) => {
    const at = `slides.${i + 1}`;
    if (![...wheres].some((w) => w.startsWith(`${at}.`))) return s;
    const hit = (part: string) => wheres.has(`${at}.${part}`);
    const headline = hit("headline") ? (s.section === "cover" && title) || SECTION_LABEL[s.section] : s.headline;
    const points = s.points.filter((_, j) => !hit(`points.${j + 1}`));
    const notes = hit("notes") ? "" : s.notes;
    const people = s.people?.filter((_, j) => !hit(`people.${j + 1}`));
    const needs = s.needs.filter((_, j) => !hit(`needs.${j + 1}`));
    const { compare, ...rest } = s;
    return {
      ...rest,
      headline,
      points,
      notes,
      needs,
      ...(compare && !hit("compare") ? { compare } : {}),
      ...(people ? { people } : {}),
      blocks: s.blocks.filter((_, j) => !hit(`blocks.${j + 1}`)),
      ...(s.ai
        ? {
            ai: {
              ...s.ai,
              ...(hit("headline") ? { headline } : {}),
              points: s.ai.points.filter((p) => !s.points.some((q, j) => q === p && hit(`points.${j + 1}`))),
              ...(hit("notes") ? { notes } : {}),
            },
          }
        : {}),
    };
  });
}
