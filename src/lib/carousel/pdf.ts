import type { SlideFont } from "./draw/fonts";
import type { Slide } from "./draw/paint";

/**
 * The document a carousel is posted as: a PDF with one picture a page. Each slide's words lie
 * unseen over its picture, right where they are drawn, so a person can search and copy them, a
 * screen reader can say them and an agent can read them.
 */

/** A line of words and where it is drawn, in the slide's pixels. */
export interface PageLine {
  text: string;
  x: number;
  baseline: number;
  size: number;
  width: number;
}

export interface PdfPage {
  /** The slide's own size. */
  width: number;
  height: number;
  /** Its picture, as large as it was drawn. */
  jpeg: { data: Uint8Array; width: number; height: number };
  lines: PageLine[];
}

/** Every line on a slide, in the order it is painted, and then what its pictures show. */
export function linesOn(slide: Slide, fonts: Record<string, SlideFont>, alt?: string): PageLine[] {
  const lines = slide.marks.flatMap((mark): PageLine[] => {
    if (mark.kind !== "words") return [];
    const text = mark.pieces.map((piece) => piece.text).join("");
    const width = fonts[mark.font]!.width(text, mark.size, mark.tracking);
    const x = mark.anchor === "end" ? mark.x - width : mark.anchor === "middle" ? mark.x - width / 2 : mark.x;
    return [{ text, x, baseline: mark.baseline, size: mark.size, width }];
  });
  const shown = slide.marks.find((mark) => mark.kind === "picture" && mark.cut);
  if (alt && shown?.kind === "picture") lines.push({ text: alt.replace(/\s+/g, " "), x: shown.x, baseline: shown.y + 40, size: 20, width: Math.min(shown.width, slide.width - shown.x) });
  return lines;
}

/** A slide is 1080 pixels wide, and its page 810 points. */
const POINTS = 0.75;

export function carouselPdf(title: string, pages: PdfPage[], language = "en"): Buffer {
  const file = new PdfFile();
  const codes = new Map<string, number>();
  /** Each character has a number of its own, and the document says which character each number is. */
  const coded = (text: string) => [...text].map((c) => hex16(codes.get(c) ?? (codes.set(c, codes.size + 1), codes.size))).join("");

  const [catalog, tree, info, font] = [file.reserve(), file.reserve(), file.reserve(), file.reserve()];
  const kids = pages.map((page) => {
    const words = page.lines.filter((line) => line.text && line.width > 0).map(({ text, x, baseline, size, width }) => {
      const natural = [...text].length * size * (LETTER / 1000);
      // The space after it keeps it apart from words further along the same line.
      return `/F ${num(size)} Tf ${num((100 * width) / natural)} Tz 1 0 0 1 ${num(x)} ${num(page.height - baseline)} Tm <${coded(`${text} `)}> Tj`;
    });
    // 3 Tr: the letters are there and nothing is painted.
    const content = [`${POINTS} 0 0 ${POINTS} 0 0 cm`, `q ${page.width} 0 0 ${page.height} 0 0 cm /P Do Q`, "BT 3 Tr", ...words, "ET"].join("\n");
    const { data, width, height } = page.jpeg;
    const picture = file.stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, data);
    const contents = file.stream("", Buffer.from(content, "latin1"));
    return file.object(
      `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${num(page.width * POINTS)} ${num(page.height * POINTS)}] /Contents ${contents} 0 R /Resources << /XObject << /P ${picture} 0 R >> /Font << /F ${font} 0 R >> >> >>`,
    );
  });

  const letters = file.stream(`/Length1 ${BLANK_FONT.length}`, BLANK_FONT);
  const which = file.stream("", Buffer.alloc(2 * (codes.size + 1)));
  const meanings = file.stream("", Buffer.from(characterMap(codes), "latin1"));
  const about = file.object(`<< /Type /FontDescriptor /FontName /Blank /Flags 4 /FontBBox [0 -300 ${LETTER} 900] /ItalicAngle 0 /Ascent 900 /Descent -300 /CapHeight 700 /StemV 80 /FontFile2 ${letters} 0 R >>`);
  const inner = file.object(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Blank /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${about} 0 R /DW ${LETTER} /CIDToGIDMap ${which} 0 R >>`);
  file.object(`<< /Type /Font /Subtype /Type0 /BaseFont /Blank /Encoding /Identity-H /DescendantFonts [${inner} 0 R] /ToUnicode ${meanings} 0 R >>`, font);
  file.object(`<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((kid) => `${kid} 0 R`).join(" ")}] >>`, tree);
  file.object(`<< /Title <FEFF${utf16(title)}> /Producer (YouGrow) >>`, info);
  file.object(`<< /Type /Catalog /Pages ${tree} 0 R /Lang (${language.replace(/[^A-Za-z0-9-]/g, "")}) /ViewerPreferences << /DisplayDocTitle true >> >>`, catalog);
  return file.end(catalog, info);
}

const num = (n: number) => String(Math.round(n * 100) / 100);
const hex16 = (n: number) => n.toString(16).padStart(4, "0").toUpperCase();
const utf16 = (text: string) => Array.from({ length: text.length }, (_, i) => hex16(text.charCodeAt(i))).join("");

function characterMap(codes: ReadonlyMap<string, number>): string {
  const all = [...codes].map(([character, code]) => `<${hex16(code)}> <${utf16(character)}>`);
  const blocks = [];
  // A block holds a hundred at most.
  for (let i = 0; i < all.length; i += 100) blocks.push(`${Math.min(100, all.length - i)} beginbfchar\n${all.slice(i, i + 100).join("\n")}\nendbfchar`);
  return [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def",
    "1 begincodespacerange <0000> <FFFF> endcodespacerange",
    ...blocks,
    "endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n");
}

/** Writes numbered objects, and at the end the table that says where each one starts. */
class PdfFile {
  private readonly parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  private readonly starts: number[] = [];
  private length = this.parts[0]!.length;

  private put(part: string | Uint8Array) {
    const bytes = typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part.buffer, part.byteOffset, part.byteLength);
    this.parts.push(bytes);
    this.length += bytes.length;
  }
  /** A number for an object that is written later. */
  reserve(): number {
    return this.starts.push(0);
  }
  object(body: string, number = this.reserve()): number {
    this.starts[number - 1] = this.length;
    this.put(`${number} 0 obj\n${body}\nendobj\n`);
    return number;
  }
  stream(entries: string, data: Uint8Array): number {
    const number = this.reserve();
    this.starts[number - 1] = this.length;
    this.put(`${number} 0 obj\n<< ${entries} /Length ${data.byteLength} >>\nstream\n`);
    this.put(data);
    this.put("\nendstream\nendobj\n");
    return number;
  }
  end(root: number, info: number): Buffer {
    const at = this.length;
    const size = this.starts.length + 1;
    this.put(`xref\n0 ${size}\n0000000000 65535 f \n${this.starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}`);
    this.put(`trailer\n<< /Size ${size} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${at}\n%%EOF\n`);
    return Buffer.concat(this.parts);
  }
}

/** How wide the unseen font's one letter is, in thousandths of the size. */
const LETTER = 500;
/**
 * A font with one letter, and nothing in it. A reader that can't find a document's font puts
 * another in its place or complains, so the words bring their own.
 */
const BLANK_FONT = blankFont();
function blankFont(): Buffer {
  const table = (length: number, ...fields: [at: number, value: number][]) => {
    const bytes = Buffer.alloc(length);
    for (const [at, value] of fields) bytes.writeInt16BE(value, at);
    return bytes;
  };
  const tables: [tag: string, bytes: Buffer][] = [
    ["glyf", table(4)],
    // Version 1, the number every font file holds, a thousand units, 8 pixels at the smallest.
    ["head", table(54, [0, 1], [12, 0x5f0f], [14, 0x3cf5], [18, 1000], [46, 8], [48, 2])],
    ["hhea", table(36, [0, 1], [4, 900], [6, -300], [10, LETTER], [34, 1])],
    ["hmtx", table(4, [0, LETTER])],
    ["loca", table(4)],
    ["maxp", table(32, [0, 1], [4, 1], [14, 2])],
  ];
  const filled = (bytes: Buffer) => Buffer.concat([bytes, Buffer.alloc(-bytes.length & 3)]);
  const sum = (bytes: Buffer) => {
    let total = 0;
    for (let i = 0; i < bytes.length; i += 4) total = (total + bytes.readUInt32BE(i)) >>> 0;
    return total;
  };
  const top = Buffer.alloc(12 + tables.length * 16);
  [1, 0, tables.length, 64, 2, 32].forEach((value, i) => top.writeUInt16BE(value, i * 2));
  let at = top.length;
  tables.forEach(([tag, bytes], i) => {
    top.write(tag, 12 + i * 16, "latin1");
    [sum(filled(bytes)), at, bytes.length].forEach((value, k) => top.writeUInt32BE(value, 16 + i * 16 + k * 4));
    at += filled(bytes).length;
  });
  const file = Buffer.concat([top, ...tables.map(([, bytes]) => filled(bytes))]);
  // The whole file has to add up to this number.
  file.writeUInt32BE((0xb1b0afba - sum(file)) >>> 0, top.length + 4 + 8);
  return file;
}
