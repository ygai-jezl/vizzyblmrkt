import type { FontTables } from "@/lib/content/imageStyle/render/sfntInfo";

/**
 * The shapes of the letters in a font file.
 *
 * A TrueType file keeps them in `glyf`: points, with curves that have one control point. An
 * OpenType one keeps them in `CFF `: small programs that draw curves with two. Brands upload both.
 *
 * A font file is someone else's data. DataView checks every read, and there is a limit to what one
 * letter may ask for and to what all of them may take together. Past either, reading throws, so a
 * broken or hostile file can't hang the server or fill its memory.
 */

/** A piece of a letter's outline, in the font's own units, with y going up. */
export type Segment =
  | readonly ["M" | "L", number, number]
  | readonly ["Q", number, number, number, number]
  | readonly ["C", number, number, number, number, number, number]
  | readonly ["Z"];

export type OutlineReader = (glyph: number) => Segment[];
/** Counts work towards what the whole font may take. */
type Did = (more: number) => void;

/** An ornate letter has several hundred. */
const MAX_SEGMENTS = 5_000;
/** In one TrueType letter with all its parts, counted before they are read. It takes two at most to make a segment. An outline counts as one more. */
const MAX_POINTS = 2 * MAX_SEGMENTS;
/** Letters made of other letters, such as é from e and an accent: how deep, and how many in all. */
const MAX_DEPTH = 6;
const MAX_PARTS = 64;
/** Instructions and numbers in one CFF letter, with the shared pieces it calls. */
const MAX_STEPS = 100_000;
/** Numbers read and points placed for all the letters ever asked of one font, a letter again each time it is drawn. Of the 200 fonts we tried, the longest carousel took 12 million in the most detailed one. */
const MAX_WORK = 25_000_000;
const MAX_CALLS = 10;
/** Bytes in one of a CFF font's lists of settings, and how many groups its letters can be in: one byte says which. */
const MAX_SETTINGS = 4_096;
const MAX_GROUPS = 256;

/** How to read the letters of this font, or null when it holds none we can draw. */
export function outlineReader(tables: FontTables): OutlineReader | null {
  let work = 0;
  const did: Did = (more) => {
    if ((work += more) > MAX_WORK) throw new Error("This font takes too long to read.");
  };
  const read = trueTypeReader(tables, did) ?? cffReader(tables, did);
  if (!read) return null;
  return (glyph) => {
    did(0); // past the limit no other letter is even begun
    const segments = read(glyph);
    if (segments.length > MAX_SEGMENTS) throw new Error("A letter in this font is too detailed to draw.");
    return segments;
  };
}

// ── TrueType ───────────────────────────────────────────────────────────────────────────────────

interface Point {
  x: number;
  y: number;
  /** On the outline, or a control point that bends it. */
  on: boolean;
}

/** A point by its number, counted through all the outlines. */
function pointAt(contours: Point[][], number: number): Point | undefined {
  for (const points of contours) {
    if (number < points.length) return points[number];
    number -= points.length;
  }
  return undefined;
}

/** What is left of what one letter may ask for. */
interface Budget {
  parts: number;
  points: number;
}

function trueTypeReader(tables: FontTables, did: Did): OutlineReader | null {
  const glyf = tables.get("glyf");
  const loca = tables.get("loca");
  const head = tables.get("head");
  if (!glyf || !loca || !head) return null;
  const longOffsets = head.getInt16(50) === 1;
  const offsetOf = (glyph: number) => (longOffsets ? loca.getUint32(glyph * 4) : loca.getUint16(glyph * 2) * 2);
  const roomBefore = sideBearings(tables);

  /** A letter's outlines in its own numbers, and where the pen stands in them. */
  const read = (glyph: number, depth: number, budget: Budget): { contours: Point[][]; pen: number } => {
    const at = offsetOf(glyph);
    if (offsetOf(glyph + 1) <= at) return { contours: [], pen: 0 }; // nothing to draw, such as a space
    const count = glyf.getInt16(at);
    const leftEdge = glyf.getInt16(at + 2);
    let pen = leftEdge - (roomBefore(glyph) ?? leftEdge);
    if (count >= 0) return { contours: simpleGlyph(glyf, at + 10, count, budget, did), pen };

    // A letter made of others, each moved into place.
    if (depth >= MAX_DEPTH) throw new Error("A letter in this font is nested too deep.");
    const contours: Point[][] = [];
    let next = at + 10;
    let more = true;
    while (more) {
      if (--budget.parts < 0) throw new Error("A letter in this font has too many parts.");
      const flags = glyf.getUint16(next);
      const child = glyf.getUint16(next + 2);
      next += 4;
      const words = (flags & 0x0001) !== 0;
      const offsets = (flags & 0x0002) !== 0;
      const arg = (i: number) => {
        if (words) return offsets ? glyf.getInt16(next + i * 2) : glyf.getUint16(next + i * 2);
        return offsets ? glyf.getInt8(next + i) : glyf.getUint8(next + i);
      };
      const first = arg(0);
      const second = arg(1);
      next += words ? 4 : 2;

      const fraction = () => {
        const n = glyf.getInt16(next) / 16384;
        next += 2;
        return n;
      };
      let [a, b, c, d] = [1, 0, 0, 1];
      if (flags & 0x0008) a = d = fraction();
      else if (flags & 0x0040) [a, d] = [fraction(), fraction()];
      else if (flags & 0x0080) [a, b, c, d] = [fraction(), fraction(), fraction(), fraction()];
      const { contours: part, pen: its } = read(child, depth + 1, budget);
      did(part.reduce((points, contour) => points + contour.length, 1)); // placed again at every level
      if (flags & 0x0200) pen = its; // the whole letter stands where this part does
      for (const points of part) for (const p of points) [p.x, p.y] = [a * p.x + c * p.y, b * p.x + d * p.y];

      let [dx, dy] = [first, second];
      if (!offsets) {
        // Two point numbers instead of a distance: the part moves until they meet.
        const [to, from] = [pointAt(contours, first), pointAt(part, second)];
        if (!to || !from) throw new Error("A letter in this font joins at a point it doesn't have.");
        [dx, dy] = [to.x - from.x, to.y - from.y];
      }
      for (const points of part) {
        for (const p of points) {
          p.x += dx;
          p.y += dy;
        }
        contours.push(points);
      }
      more = (flags & 0x0020) !== 0;
    }
    return { contours, pen };
  };

  return (glyph) => {
    const { contours, pen } = read(glyph, 0, { parts: MAX_PARTS, points: MAX_POINTS });
    return contours.flatMap((points) => contourSegments(points.map((p) => ({ ...p, x: p.x - pen }))));
  };
}

/**
 * How far from the pen each letter's left edge goes, where the file says. It is most often where the
 * letter was drawn anyway, but not always: without it "+" in Times New Roman Italic touches what
 * comes before it.
 */
function sideBearings(tables: FontTables): (glyph: number) => number | null {
  const hmtx = tables.get("hmtx");
  const paired = tables.get("hhea")?.getUint16(34) ?? 0; // letters written with a width as well; the rest have only this
  return (glyph) => {
    const at = glyph < paired ? glyph * 4 + 2 : paired * 4 + (glyph - paired) * 2;
    return hmtx && at + 2 <= hmtx.byteLength ? hmtx.getInt16(at) : null;
  };
}

function simpleGlyph(v: DataView, start: number, count: number, budget: Budget, did: Did): Point[][] {
  const spend = (points: number) => {
    did(points);
    if ((budget.points -= points) < 0) throw new Error("A letter in this font is too detailed to draw.");
  };
  spend(count);
  let at = start;
  const ends: number[] = [];
  for (let i = 0; i < count; i++, at += 2) {
    const end = v.getUint16(at);
    if (end < (ends[i - 1] ?? 0)) throw new Error("A letter in this font is damaged.");
    ends.push(end);
  }
  if (count === 0) return [];
  const total = ends[count - 1]! + 1;
  spend(total);
  at += 2 + v.getUint16(at); // the hinting program, for small sizes on old screens

  const flags: number[] = [];
  while (flags.length < total) {
    const flag = v.getUint8(at++);
    const times = flag & 0x08 ? v.getUint8(at++) + 1 : 1;
    for (let i = 0; i < times && flags.length < total; i++) flags.push(flag);
  }
  // Each number is the distance from the one before: one byte with its sign in the flags, the same
  // as before, or two bytes.
  const axis = (short: number, same: number) => {
    let value = 0;
    return flags.map((flag) => {
      if (flag & short) value += flag & same ? v.getUint8(at++) : -v.getUint8(at++);
      else if (!(flag & same)) {
        value += v.getInt16(at);
        at += 2;
      }
      return value;
    });
  };
  const xs = axis(0x02, 0x10);
  const ys = axis(0x04, 0x20);

  let from = 0;
  return ends.map((end) => {
    const points: Point[] = [];
    for (let i = from; i <= end; i++) points.push({ x: xs[i]!, y: ys[i]!, on: (flags[i]! & 0x01) !== 0 });
    from = end + 1;
    return points;
  });
}

/** A closed outline from its points. Between two control points in a row lies a point the file leaves out. */
function contourSegments(points: Point[]): Segment[] {
  if (points.length < 2) return []; // one point alone only marks a place
  const between = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, on: true });
  const firstOn = points.findIndex((p) => p.on);
  const start = firstOn >= 0 ? points[firstOn]! : between(points[points.length - 1]!, points[0]!);
  const rest = firstOn >= 0 ? [...points.slice(firstOn + 1), ...points.slice(0, firstOn)] : points;

  const out: Segment[] = [["M", start.x, start.y]];
  let control: Point | null = null;
  for (const p of [...rest, start]) {
    if (p.on) {
      out.push(control ? ["Q", control.x, control.y, p.x, p.y] : ["L", p.x, p.y]);
      control = null;
    } else {
      if (control) {
        const mid = between(control, p);
        out.push(["Q", control.x, control.y, mid.x, mid.y]);
      }
      control = p;
    }
  }
  out.push(["Z"]);
  return out;
}

// ── CFF ────────────────────────────────────────────────────────────────────────────────────────

/** A CFF list of byte ranges. */
interface ByteList {
  count: number;
  /** The first byte after the list. */
  end: number;
  range: (i: number) => readonly [start: number, end: number];
}

function byteList(v: DataView, at: number): ByteList {
  const count = v.getUint16(at);
  if (count === 0) {
    return {
      count,
      end: at + 2,
      range: () => {
        throw new Error("This font calls something it doesn't have.");
      },
    };
  }
  const size = v.getUint8(at + 2);
  if (size < 1 || size > 4) throw new Error("This font's lists can't be read.");
  const offset = (i: number) => {
    let n = 0;
    for (let k = 0; k < size; k++) n = n * 256 + v.getUint8(at + 3 + i * size + k);
    return n;
  };
  const data = at + 2 + (count + 1) * size; // offsets count from 1
  return {
    count,
    end: data + offset(count),
    range: (i) => {
      if (!(i >= 0 && i < count)) throw new Error("This font calls something it doesn't have.");
      return [data + offset(i), data + offset(i + 1)];
    },
  };
}

/** A CFF dictionary: each setting's numbers, by the setting's code (1200 and up for two byte codes). */
function dictionary(v: DataView, start: number, end: number): Map<number, number[]> {
  if (end - start > MAX_SETTINGS) throw new Error("This font's settings can't be read.");
  const out = new Map<number, number[]>();
  let numbers: number[] = [];
  let at = start;
  while (at < end) {
    const b = v.getUint8(at++);
    if (b <= 21) {
      out.set(b === 12 ? 1200 + v.getUint8(at++) : b, numbers);
      numbers = [];
    } else if (b === 28) {
      numbers.push(v.getInt16(at));
      at += 2;
    } else if (b === 29) {
      numbers.push(v.getInt32(at));
      at += 4;
    } else if (b === 30) {
      // A decimal number, two digits a byte until a half byte of 15. None of the settings we read is one.
      let pair: number;
      do pair = v.getUint8(at++);
      while (pair >> 4 !== 15 && (pair & 15) !== 15);
      numbers.push(0);
    } else if (b >= 32 && b <= 246) numbers.push(b - 139);
    else if (b >= 247 && b <= 250) numbers.push((b - 247) * 256 + v.getUint8(at++) + 108);
    else if (b >= 251 && b <= 254) numbers.push(-(b - 251) * 256 - v.getUint8(at++) - 108);
  }
  return out;
}

const CHARSTRINGS = 17;
const PRIVATE = 18;
const LOCAL_PIECES = 19;
const CID_NAMES = 1230;
const CID_PARTS = 1236;
const CID_PART_OF = 1237;

function cffReader(tables: FontTables, did: Did): OutlineReader | null {
  const v = tables.get("CFF ");
  if (!v) return null;
  const names = byteList(v, v.getUint8(2));
  const tops = byteList(v, names.end);
  const strings = byteList(v, tops.end);
  const shared = byteList(v, strings.end);
  const top = dictionary(v, ...tops.range(0));
  const at = top.get(CHARSTRINGS)?.[0];
  if (!at) return null;
  const letters = byteList(v, at);

  const piecesOf = (dict: Map<number, number[]>): ByteList | null => {
    const [size, start] = dict.get(PRIVATE) ?? [];
    if (size === undefined || start === undefined) return null;
    const offset = dictionary(v, start, start + size).get(LOCAL_PIECES)?.[0];
    return offset ? byteList(v, start + offset) : null;
  };

  let localFor: (glyph: number) => ByteList | null;
  if (top.has(CID_NAMES)) {
    // A font with very many letters keeps them in groups, each with its own pieces.
    const groups = byteList(v, top.get(CID_PARTS)![0]!);
    if (groups.count > MAX_GROUPS) throw new Error("This font's groups of letters can't be read.");
    const pieces = Array.from({ length: groups.count }, (_, i) => piecesOf(dictionary(v, ...groups.range(i))));
    const groupOf = letterGroups(v, top.get(CID_PART_OF)![0]!);
    localFor = (glyph) => pieces[groupOf(glyph)] ?? null;
  } else {
    const own = piecesOf(top);
    localFor = () => own;
  }
  return (glyph) => drawProgram(v, letters.range(glyph), localFor(glyph), shared, did);
}

function letterGroups(v: DataView, at: number): (glyph: number) => number {
  const format = v.getUint8(at);
  if (format === 0) return (glyph) => v.getUint8(at + 1 + glyph);
  if (format !== 3) throw new Error("This font's groups of letters can't be read.");
  const ranges = v.getUint16(at + 1);
  return (glyph) => {
    // The last range that starts at this letter or before it. They are in order, so by halves.
    let [low, high] = [0, ranges - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (v.getUint16(at + 3 + middle * 3) <= glyph) low = middle;
      else high = middle - 1;
    }
    return v.getUint8(at + 5 + low * 3);
  };
}

/** Runs one letter's drawing program (Type 2 charstring). Every distance is from where the pen is. */
function drawProgram(v: DataView, range: readonly [number, number], local: ByteList | null, shared: ByteList, did: Did): Segment[] {
  const out: Segment[] = [];
  const stack: number[] = [];
  let [x, y] = [0, 0];
  let hints = 0;
  let steps = 0;
  let open = false;

  const close = () => {
    if (open) out.push(["Z"]);
    open = false;
  };
  const move = (dx: number, dy: number) => {
    close();
    open = true;
    [x, y] = [x + dx, y + dy];
    out.push(["M", x, y]);
  };
  const line = (dx: number, dy: number) => {
    [x, y] = [x + dx, y + dy];
    out.push(["L", x, y]);
  };
  const curve = (dx1: number, dy1: number, dx2: number, dy2: number, dx3: number, dy3: number) => {
    const [x1, y1] = [x + dx1, y + dy1];
    const [x2, y2] = [x1 + dx2, y1 + dy2];
    [x, y] = [x2 + dx3, y2 + dy3];
    out.push(["C", x1, y1, x2, y2, x, y]);
  };
  const lines = (from: number, to: number) => {
    for (let i = from; i + 2 <= to; i += 2) line(stack[i]!, stack[i + 1]!);
  };
  const curves = (from: number, to: number) => {
    for (let i = from; i + 6 <= to; i += 6) {
      curve(stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, stack[i + 4]!, stack[i + 5]!);
    }
  };
  const piece = (list: ByteList | null) => {
    if (!list) throw new Error("This font calls something it doesn't have.");
    const bias = list.count < 1240 ? 107 : list.count < 33900 ? 1131 : 32768;
    return list.range((stack.pop() ?? NaN) + bias);
  };

  /** True once the letter is finished. A move may have the letter's width before its own numbers, so it reads from the end. */
  const run = ([start, end]: readonly [number, number], depth: number): boolean => {
    if (depth > MAX_CALLS) throw new Error("A letter in this font is nested too deep.");
    let at = start;
    while (at < end) {
      if (++steps > MAX_STEPS) throw new Error("A letter in this font is too detailed to draw.");
      const b = v.getUint8(at++);
      if (b >= 32 || b === 28) {
        if (b === 28) {
          stack.push(v.getInt16(at));
          at += 2;
        } else if (b <= 246) stack.push(b - 139);
        else if (b <= 250) stack.push((b - 247) * 256 + v.getUint8(at++) + 108);
        else if (b <= 254) stack.push(-(b - 251) * 256 - v.getUint8(at++) - 108);
        else {
          stack.push(v.getInt32(at) / 65536);
          at += 4;
        }
        continue;
      }
      if (b === 10 || b === 29) {
        if (run(piece(b === 10 ? local : shared), depth + 1)) return true;
        continue;
      }
      if (b === 11) return false;

      const n = stack.length;
      const s = (i: number) => stack[i] ?? 0;
      switch (b) {
        case 1: // hints, for small sizes on old screens: counted, because the masks below are as long as they are many
        case 3:
        case 18:
        case 23:
          hints += n >> 1;
          break;
        case 19:
        case 20:
          hints += n >> 1;
          at += (hints + 7) >> 3;
          break;
        case 21:
          move(s(n - 2), s(n - 1));
          break;
        case 22:
          move(s(n - 1), 0);
          break;
        case 4:
          move(0, s(n - 1));
          break;
        case 5:
          lines(0, n);
          break;
        case 6: // lines that take turns, across and up
        case 7:
          for (let i = 0; i < n; i++) {
            if ((i % 2 === 0) === (b === 6)) line(s(i), 0);
            else line(0, s(i));
          }
          break;
        case 8:
          curves(0, n);
          break;
        case 24:
          curves(0, n - 2);
          lines(n - 2, n);
          break;
        case 25:
          lines(0, n - 6);
          curves(n - 6, n);
          break;
        case 26: {
          // curves that start and end going up
          let dx = n % 4 ? s(0) : 0;
          for (let i = n % 4 ? 1 : 0; i + 4 <= n; i += 4) {
            curve(dx, s(i), s(i + 1), s(i + 2), 0, s(i + 3));
            dx = 0;
          }
          break;
        }
        case 27: {
          // curves that start and end going across
          let dy = n % 4 ? s(0) : 0;
          for (let i = n % 4 ? 1 : 0; i + 4 <= n; i += 4) {
            curve(s(i), dy, s(i + 1), s(i + 2), s(i + 3), 0);
            dy = 0;
          }
          break;
        }
        case 30: // curves that take turns, up then across
        case 31: {
          let up = b === 30;
          for (let i = 0; i + 4 <= n; i += 4) {
            const last = n - i === 5 ? s(i + 4) : 0;
            if (up) curve(0, s(i), s(i + 1), s(i + 2), s(i + 3), last);
            else curve(s(i), 0, s(i + 1), s(i + 2), last, s(i + 3));
            up = !up;
          }
          break;
        }
        case 12: {
          // two curves that make one shallow bend
          const kind = v.getUint8(at++);
          if (kind === 34) {
            curve(s(0), 0, s(1), s(2), s(3), 0);
            curve(s(4), 0, s(5), -s(2), s(6), 0);
          } else if (kind === 35) curves(0, 12);
          else if (kind === 36) {
            curve(s(0), s(1), s(2), s(3), s(4), 0);
            curve(s(5), 0, s(6), s(7), s(8), -(s(1) + s(3) + s(7)));
          } else if (kind === 37) {
            const dx = s(0) + s(2) + s(4) + s(6) + s(8);
            const dy = s(1) + s(3) + s(5) + s(7) + s(9);
            const across = Math.abs(dx) > Math.abs(dy);
            curves(0, 6);
            curve(s(6), s(7), s(8), s(9), across ? s(10) : -dx, across ? -dy : s(10));
          } else throw new Error("A letter in this font uses something we can't draw.");
          break;
        }
        case 14:
          // Four numbers here mean an accented letter named by an old code, which no font made for years uses.
          if (n >= 4) throw new Error("A letter in this font uses something we can't draw.");
          close();
          return true;
        default:
          throw new Error("A letter in this font uses something we can't draw.");
      }
      stack.length = 0;
    }
    return false;
  };

  try {
    run(range, 0);
  } finally {
    did(steps);
  }
  close();
  return out;
}
