import { u16, u32 } from "./fontFile";

/** Builds a font's rules about letters next to each other, for tests. A letter goes by its number in the font: the first is 1. */

/** Two byte numbers, then the tables they point at: each `null` becomes the place where the next of those starts. */
function pointing(numbers: (number | null)[], ...tables: Buffer[]): Buffer {
  let at = numbers.length * 2;
  const starts = tables.map((table) => (at += table.length) - table.length);
  return Buffer.concat([u16(...numbers.map((n) => n ?? starts.shift()!)), ...tables]);
}
const each = (tables: unknown[]) => tables.map(() => null);

function tagged(entries: [tag: string, table: Buffer][]): Buffer {
  let at = 2 + entries.length * 6;
  const records = entries.map(([tag, table]) => Buffer.concat([Buffer.from(tag, "latin1"), u16((at += table.length) - table.length)]));
  return Buffer.concat([u16(entries.length), ...records, ...entries.map(([, table]) => table)]);
}

export interface TestRule {
  type: number;
  parts: Buffer[];
}

/** A GSUB or GPOS table: for each script its features, each with the numbers of its rules in the list. A rule can be written out by hand, and a script can name its features many `times`. */
export function rules(scripts: Record<string, Record<string, number[]>>, list: (TestRule | Buffer)[], times = 1): Buffer {
  let feature = 0;
  const ofScripts = Object.entries(scripts).map(([tag, own]): [string, Buffer] => {
    const numbers = Object.keys(own).map(() => feature++);
    return [tag, pointing([null, 0], u16(0, 0xffff, numbers.length * times, ...Array.from({ length: times }, () => numbers).flat()))];
  });
  const features = Object.values(scripts).flatMap((own) => Object.entries(own));
  const ofFeatures = features.map(([tag, numbers]): [string, Buffer] => [tag, u16(0, numbers.length, ...numbers)]);
  const ofRules = list.map((rule) => (Buffer.isBuffer(rule) ? rule : pointing([rule.type, 0, rule.parts.length, ...each(rule.parts)], ...rule.parts)));
  return pointing([1, 0, null, null, null], tagged(ofScripts), tagged(ofFeatures), pointing([list.length, ...each(list)], ...ofRules));
}

/** The letters a rule is about, one by one or as ranges. */
export const letters = (...glyphs: number[]) => u16(1, glyphs.length, ...glyphs);
export const letterRanges = (...ranges: [first: number, last: number][]) => {
  let place = 0;
  return u16(2, ranges.length, ...ranges.flatMap(([first, last]) => [first, last, (place += last - first + 1) - (last - first + 1)]));
};
/** The group each letter is in: a run of them from `first`, or as ranges. */
export const groups = (first: number, ...of: number[]) => u16(1, first, of.length, ...of);
export const groupRanges = (...ranges: [first: number, last: number, group: number][]) => u16(2, ranges.length, ...ranges.flat());

// Parts of a GSUB rule: type 1 swaps, type 4 joins.
export const swapBy = (about: Buffer, howFar: number) => pointing([1, null, howFar], about);
export const swapFor = (about: Buffer, to: number[]) => pointing([2, null, to.length, ...to], about);
export const join = (about: Buffer, sets: { then: number[]; make: number }[][]) =>
  pointing([1, null, sets.length, ...each(sets)], about, ...sets.map((set) => pointing([set.length, ...each(set)], ...set.map(({ then, make }) => u16(make, then.length + 1, ...then)))));

// Parts of a GPOS rule: type 2 spaces a pair. Each gives the second letter a place (which nothing here reads) before the space.
export const pairs = (about: Buffer, sets: [right: number, space: number][][]) =>
  pointing([1, null, 5, 1, sets.length, ...each(sets)], about, ...sets.map((set) => u16(set.length, ...set.flatMap(([right, space]) => [right, 9, space, 9]))));
export const pairGroups = (about: Buffer, left: Buffer, right: Buffer, spaces: number[][]) =>
  pointing([2, null, 5, 1, null, null, spaces.length, spaces[0]!.length, ...spaces.flat().flatMap((space) => [9, space, 9])], about, left, right);

/** A part that only says where the real one is, as big fonts write them (types 7 in GSUB and 9 in GPOS). */
export const elsewhere = (type: number, part: Buffer) => Buffer.concat([u16(1, type), u32(8), part]);

/** The table older fonts keep pairs in, as Windows and as Apple write it. */
export const oldPairs = (list: [left: number, right: number, space: number][], apple = false) => {
  const body = u16(list.length, 0, 0, 0, ...list.flat());
  return apple ? Buffer.concat([u32(0x00010000, 1, body.length + 8), u16(0, 0), body]) : Buffer.concat([u16(0, 1, 0, body.length + 6, 1), body]);
};
