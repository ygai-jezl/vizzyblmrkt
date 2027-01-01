/**
 * Builds small font files for tests: only the tables drawing reads, with letters written out by
 * hand. Real fonts never hold the broken and hostile letters a test needs.
 */

const u8 = (...n: number[]) => Buffer.from(n.map((x) => x & 0xff));
export const u16 = (...n: number[]) => Buffer.from(n.flatMap((x) => [(x >> 8) & 0xff, x & 0xff]));
export const u32 = (...n: number[]) => Buffer.from(n.flatMap((x) => [(x >>> 24) & 0xff, (x >>> 16) & 0xff, (x >>> 8) & 0xff, x & 0xff]));

export interface TestLetter {
  character: string;
  /** In thousandths of the size. */
  advance: number;
  /** How far from the pen its left edge goes. Every outline here says its own left edge is at 0. */
  bearing?: number;
  /** Its bytes: a `glyf` entry or a CFF program. */
  outline: Buffer;
}

export interface TestFile {
  /** Shapes CFF letters call by number: this font's own, and the ones it shares. */
  local?: Buffer[];
  shared?: Buffer[];
  /** CFF letters in groups, as fonts with very many keep them: the group each letter is in, one by one or as ranges, and each group's own pieces. */
  groups?: { of: number[]; ranges?: boolean; local: Buffer[][] };
  /** Settings a CFF font gives before the one that says where its pieces are. */
  settings?: number;
  /** How far letters reach above and below the line, and what the Windows table says of the same. */
  tall?: [ascent: number, descent: number];
  windows?: [ascent: number, descent: number];
  /** Widths are written for this many letters. The last one stands for the rest, which have only their bearing, or nothing when the file is `cut`. */
  widths?: number;
  cut?: boolean;
  /** Rules about letters next to each other: tables from fontRules.ts, or broken ones. */
  neighbours?: { GSUB?: Buffer; GPOS?: Buffer; kern?: Buffer };
}

export const UNITS = 1000;

/** Letter 0 is the one a font draws for a character it lacks; here it is empty. */
export function fontFile(kind: "TrueType" | "CFF", letters: TestLetter[], more: TestFile = {}): Buffer {
  const widths = more.widths ?? letters.length + 1;
  const [ascent, descent] = more.tall ?? [800, -200];
  const head = Buffer.alloc(54);
  head.writeUInt16BE(UNITS, 18);
  head.writeInt16BE(1, 50); // four byte places in loca
  const hhea = Buffer.alloc(36);
  hhea.writeInt16BE(ascent, 4);
  hhea.writeInt16BE(descent, 6);
  hhea.writeUInt16BE(widths, 34);
  const across = [{ advance: 500 }, ...letters].map(({ advance, bearing = 0 }: { advance: number; bearing?: number }) => ({ advance, bearing }));
  const hmtx = Buffer.concat(across.map((l, i) => (i < widths ? u16(l.advance, l.bearing) : more.cut ? u16() : u16(l.bearing))));
  const groups = letters.map((l, i) => ({ code: l.character.codePointAt(0)!, glyph: i + 1 })).sort((a, b) => a.code - b.code);
  const cmap = Buffer.concat([
    u16(0, 1, 3, 10),
    u32(12),
    u16(12, 0),
    u32(16 + groups.length * 12, 0, groups.length),
    ...groups.map((g) => u32(g.code, g.code, g.glyph)),
  ]);
  const tables: Record<string, Buffer> = { head, hhea, hmtx, cmap, ...more.neighbours };
  if (more.windows) {
    tables["OS/2"] = Buffer.alloc(96);
    more.windows.forEach((n, i) => tables["OS/2"]!.writeInt16BE(n, 68 + i * 2));
  }
  if (kind === "CFF") return sfnt(0x4f54544f, { ...tables, "CFF ": cffTable([program("endchar"), ...letters.map((l) => l.outline)], more) });

  const outlines = letters.map((l) => (l.outline.length % 4 ? Buffer.concat([l.outline, Buffer.alloc(4 - (l.outline.length % 4))]) : l.outline));
  const offsets = [0, 0];
  for (const o of outlines) offsets.push(offsets[offsets.length - 1]! + o.length);
  return sfnt(0x00010000, { ...tables, glyf: Buffer.concat(outlines), loca: u32(...offsets) });
}

function sfnt(signature: number, tables: Record<string, Buffer>): Buffer {
  const names = Object.keys(tables).sort();
  let at = 12 + names.length * 16;
  const records: Buffer[] = [];
  const bodies: Buffer[] = [];
  for (const name of names) {
    const body = tables[name]!;
    records.push(Buffer.from(name, "latin1"), u32(0, at, body.length));
    const padded = Buffer.concat([body, Buffer.alloc((4 - (body.length % 4)) % 4)]);
    bodies.push(padded);
    at += padded.length;
  }
  return Buffer.concat([u32(signature), u16(names.length, 0, 0, 0), ...records, ...bodies]);
}

// ── TrueType letters ───────────────────────────────────────────────────────────────────────────

/** A letter from its outlines: each point's place, and whether it is on the line or bends it. */
export function outline(...contours: [x: number, y: number, on: boolean][][]): Buffer {
  const points = contours.flat();
  let count = 0;
  const ends = contours.map((c) => (count += c.length) - 1);
  const steps = (axis: 0 | 1) => points.map((p, i) => p[axis] - (i ? points[i - 1]![axis] : 0));
  return Buffer.concat([u16(contours.length, 0, 0, 0, 0), u16(...ends), u16(0), u8(...points.map((p) => (p[2] ? 1 : 0))), u16(...steps(0)), u16(...steps(1))]);
}

export interface TestPart {
  /** Its number in the font: the first letter is 1. */
  letter: number;
  /** How far it moves; or with `meet`, the point of the letter so far, and the point of this part, that must meet. */
  x: number;
  y: number;
  meet?: boolean;
  /** One scale, one for each way, or a turn. */
  scale?: [number] | [number, number] | [number, number, number, number];
  /** Written in one byte each instead of two. */
  small?: boolean;
  /** The whole letter stands where this part does. */
  lends?: boolean;
}

/** A letter made of others. */
export function composite(parts: TestPart[]): Buffer {
  return Buffer.concat([
    u16(-1, 0, 0, 0, 0),
    ...parts.flatMap(({ letter, x, y, meet, scale = [], small, lends }, i) => {
      const how = { 0: 0, 1: 0x08, 2: 0x40, 4: 0x80 }[scale.length]!;
      const flags = (small ? 0 : 0x01) | (meet ? 0 : 0x02) | how | (i < parts.length - 1 ? 0x20 : 0) | (lends ? 0x200 : 0);
      return [u16(flags, letter), small ? u8(x, y) : u16(x, y), u16(...scale.map((n) => Math.round(n * 16384)))];
    }),
  ]);
}

// ── CFF letters ────────────────────────────────────────────────────────────────────────────────

const CODES = {
  hstem: [1],
  vstem: [3],
  vmoveto: [4],
  rlineto: [5],
  hlineto: [6],
  vlineto: [7],
  rrcurveto: [8],
  callsubr: [10],
  return: [11],
  hflex: [12, 34],
  flex: [12, 35],
  hflex1: [12, 36],
  flex1: [12, 37],
  endchar: [14],
  hstemhm: [18],
  hintmask: [19],
  rmoveto: [21],
  hmoveto: [22],
  rcurveline: [24],
  rlinecurve: [25],
  vvcurveto: [26],
  hhcurveto: [27],
  callgsubr: [29],
  vhcurveto: [30],
  hvcurveto: [31],
} as const;

/** A number in as few bytes as it fits, as real files write them. */
function short(n: number): Buffer {
  if (!Number.isInteger(n)) return Buffer.concat([u8(255), u32(Math.round(n * 65536))]);
  if (Math.abs(n) <= 107) return u8(n + 139);
  if (Math.abs(n) <= 1131) return u8((n > 0 ? 247 : 251) + ((Math.abs(n) - 108) >> 8), Math.abs(n) - 108);
  return Buffer.concat([u8(28), u16(n)]);
}

/** A CFF drawing program: numbers, then what to do with them. `{ bytes }` goes in as it is. */
export function program(...steps: (number | keyof typeof CODES | { bytes: number[] })[]): Buffer {
  return Buffer.concat(steps.map((s) => (typeof s === "number" ? short(s) : typeof s === "string" ? u8(...CODES[s]) : u8(...s.bytes))));
}

function list(items: Buffer[]): Buffer {
  if (!items.length) return u16(0);
  let at = 1;
  const offsets = [1, ...items.map((i) => (at += i.length))];
  return Buffer.concat([u16(items.length), u8(2), u16(...offsets), ...items]);
}

function cffTable(programs: Buffer[], { local = [], shared = [], groups, settings = 0 }: TestFile): Buffer {
  // A font's own pieces start right after its settings, the last of which says how many bytes that is.
  const others = u8(...Array.from({ length: settings }, () => [139, 20]).flat());
  const own = Buffer.concat([others, short(others.length + (settings ? 4 : 2)), u8(19)]);
  const sets = (groups?.local ?? [local]).map((pieces) => Buffer.concat([own, list(pieces)]));
  const matrix = u8(30, 0x0a, 0x00, 0x1f, 139, 139, 30, 0x0a, 0x00, 0x1f, 139, 139, 12, 7); // 0.001 0 0 0.001 0 0: a setting nothing here reads

  // Places are written in as few bytes as they fit, so one can move the next: round again until they stay put.
  for (let places: number[] = []; ; ) {
    const place = (i: number) => short(places[i] ?? 0);
    const setOf = (i: number) => Buffer.concat([short(own.length), place(i), u8(18)]);
    const letters = Buffer.concat([u8(29), u32(places[0] ?? 0), u8(17)]);
    const top = groups
      ? [short(0), short(0), short(0), u8(12, 30), letters, place(1), u8(12, 37), place(2), u8(12, 36)]
      : [matrix, letters, setOf(1)];
    const start = Buffer.concat([u8(1, 0, 4, 2), list([Buffer.from("Test")]), list([Buffer.concat(top)]), list([]), list(shared)]);
    const rest = [list(programs), ...(groups ? [groupOfEach(groups), list(sets.map((_, i) => setOf(3 + i)))] : []), ...sets];
    let end = start.length;
    const found = rest.map((part) => (end += part.length) - part.length);
    if (found.join() === places.join()) return Buffer.concat([start, ...rest]);
    places = found;
  }
}

function groupOfEach({ of, ranges }: NonNullable<TestFile["groups"]>): Buffer {
  const all = [0, ...of]; // letter 0 is in the first
  if (!ranges) return u8(0, ...all);
  const starts = all.flatMap((group, i) => (i && all[i - 1] === group ? [] : [i]));
  return Buffer.concat([u8(3), u16(starts.length), ...starts.flatMap((i) => [u16(i), u8(all[i]!)]), u16(all.length)]);
}
