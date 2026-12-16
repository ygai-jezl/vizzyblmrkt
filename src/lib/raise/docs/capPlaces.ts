import type { CapPlace } from "@/lib/raise/capTableMatch";
import { stripTokens } from "./text";
import type { Slide } from "./types";

/**
 * A deck's places for the cap table match (capTableMatch.ts): each slide's headline, points, compare
 * cells, people lines and notes, and each number's words (its name, where it came from, the words it
 * was typed from) with its value and chart, named as Vizzy's issues name them. Tokens are taken out
 * of the words, as a block's figure is checked as its value. Pure.
 */
export function deckPlaces(slides: readonly Slide[], title?: string): CapPlace[] {
  const out: CapPlace[] = title !== undefined ? [{ where: "title", text: title }] : [];
  slides.forEach((s, i) => {
    const at = `slides.${i + 1}`;
    out.push({ where: `${at}.headline`, text: stripTokens(s.headline) });
    s.points.forEach((p, j) => out.push({ where: `${at}.points.${j + 1}`, text: stripTokens(p) }));
    if (s.compare) out.push({ where: `${at}.compare`, text: [s.compare.leftTitle, s.compare.rightTitle, ...s.compare.rows.flatMap((r) => [stripTokens(r.left), stripTokens(r.right)])].join("\n") });
    (s.people ?? []).forEach((p, j) => out.push({ where: `${at}.people.${j + 1}`, text: `${p.role}\n${p.line}` }));
    out.push({ where: `${at}.notes`, text: stripTokens(s.notes) });
    s.blocks.forEach((b, j) => {
      const unit = { unit: b.unit, currency: b.currency ?? null };
      out.push({
        where: `${at}.blocks.${j + 1}`,
        text: [b.name, b.noun, b.source.from, b.source.quote, ...(b.series ?? []).map((p) => p.label)].filter(Boolean).join("\n"),
        values: [{ value: b.value, ...unit }, ...(b.series ?? []).map((p) => ({ value: p.value, ...unit }))],
      });
    });
  });
  return out;
}
