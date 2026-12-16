import { capTableFigureIn, capTableWordIn } from "@/lib/raise/capTableWords";
import { renderText } from "./text";
import type { Slide } from "./types";
import { OP_ISSUES } from "./words";

/**
 * The cap table figures a change by Vizzy would put on a deck, read from what it would save, not
 * from what it was asked: the model's words can carry a figure the ask never held. Only text the
 * change made or changed is read, so a figure the person typed on a slide themselves never stops
 * Vizzy's other changes to that slide; a slide that is new is read whole.
 *
 * - Headline, points, compare cells, people lines and speaker notes: a cap table word with a figure
 *   near it (capTableFigureIn), read as rendered, with each block's figure in place of its token.
 *   A compare column is read with its title as a heading, and a row's two cells together.
 * - A number block that is new: its name and each of its chart labels, for any cap table word
 *   (capTableWordIn), as a typed number's name is.
 *
 * Each issue names the slide and the part, with OP_ISSUES.capTable. Empty when none. Pure.
 */
export function capTableIssues(before: readonly Slide[], after: readonly Slide[], title?: { before?: string; after: string }): string[] {
  const issues: string[] = [];
  if (title && title.after !== title.before) {
    const word = capTableFigureIn(title.after);
    if (word) issues.push(`title: ${OP_ISSUES.capTable(word)}`);
  }
  const old = new Map(before.map((s) => [s.id, s]));
  after.forEach((s, i) => {
    const n = i + 1;
    const was = old.get(s.id);
    const r = (t: string) => renderText(t, s.blocks);
    const free = (where: string, text: string) => {
      const word = capTableFigureIn(text);
      if (word) issues.push(`slides.${n}.${where}: ${OP_ISSUES.capTable(word)}`);
    };
    if (!was || s.headline !== was.headline) free("headline", r(s.headline));
    const oldPoints = new Set(was?.points ?? []);
    s.points.forEach((p, j) => {
      if (!oldPoints.has(p)) free(`points.${j + 1}`, r(p));
    });
    if (s.compare && JSON.stringify(s.compare) !== JSON.stringify(was?.compare)) {
      const c = s.compare;
      free("compare", `${c.leftTitle}:\n${c.rows.map((row) => `- ${r(row.left)}`).join("\n")}`);
      free("compare", `${c.rightTitle}:\n${c.rows.map((row) => `- ${r(row.right)}`).join("\n")}`);
      c.rows.forEach((row, j) => free(`compare.rows.${j + 1}`, `${r(row.left)}: ${r(row.right)}`));
    }
    const oldPeople = new Set((was?.people ?? []).map((p) => JSON.stringify(p)));
    (s.people ?? []).forEach((p, j) => {
      if (!oldPeople.has(JSON.stringify(p))) free(`people.${j + 1}`, `${p.role}. ${p.line}`);
    });
    if (!was || s.notes !== was.notes) free("notes", r(s.notes));
    const oldBlocks = new Set((was?.blocks ?? []).map((b) => b.id));
    s.blocks.forEach((b, j) => {
      if (oldBlocks.has(b.id)) return;
      const word = capTableWordIn(b.name) ?? (b.series ?? []).map((p) => capTableWordIn(p.label)).find(Boolean) ?? null;
      if (word) issues.push(`slides.${n}.blocks.${j + 1}: ${OP_ISSUES.capTable(word)}`);
    });
  });
  return [...new Set(issues)];
}
