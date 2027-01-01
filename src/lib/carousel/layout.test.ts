import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { Picture } from "./crop";
import { openFont, type SlideFont } from "./draw/fonts";
import { paintSlide, type Mark } from "./draw/paint";
import { layOut, MADE_UP, SWIPE, type LaidOut, type Logo, type SlideBrand } from "./layout";
import { lookFor } from "./look";
import { CAROUSEL_LIMITS, SLIDE_SIZE, SlideSchema } from "./types";
import { MARGIN } from "./typeset";

const { width: W, height: H } = SLIDE_SIZE;
const L = CAROUSEL_LIMITS;
const file = (name: string) => openFont(readFileSync(join(process.cwd(), "public/email-fonts", `${name}.v1.woff`)))!;
const [poppins, inter] = [file("poppins-700"), file("inter-400")];
/** Every letter is so many times as wide as the size. */
const letters = (wide: number): SlideFont => ({
  ascent: 0.9,
  descent: 0.3,
  width: (text, size, tracking = 0) => size * (wide * [...text].length + Math.max(0, [...text].length - 1) * tracking),
  paths: () => [],
  missing: (text) => [...new Set(text)].filter((c) => c > "\u2fff"),
});

const colors = { palette: [{ hex: "#101014" }, { hex: "#ffffff" }, { hex: "#f3ead9" }], accent: "#e4572e" };
const looks = { dark: lookFor(colors, "dark"), light: lookFor(colors, "light") };
const brandOf = (heading: SlideFont, body: SlideFont, logo: Logo | null = null, name = "Acme Bakery"): SlideBrand => ({
  name,
  language: "en",
  fonts: { title: heading, figure: heading, headline: heading, name: heading, body, caption: body },
  looks,
  logos: { dark: logo, light: logo },
});
const acme = brandOf(poppins, inter);
const square: Logo = { image: new Uint8Array(), width: 400, height: 400, plate: "#ffffff" };
const wide: Logo = { image: new Uint8Array(), width: 1600, height: 200 };

const picture = (width: number, height: number, density = 2): Picture => ({ image: new Uint8Array(), width, height, density });
const pictures = new Map([
  ["laptop", picture(2880, 1800)],
  ["phone", picture(1170, 2532, 3)],
  ["dot", picture(2, 2)],
  ["strip", picture(20, 20_000)],
]);
const all = (id: string, more: object = {}) => ({ picture: id, area: { x: 0, y: 0, width: pictures.get(id)!.width, height: pictures.get(id)!.height }, ...more });
const cut = (width: number, height: number, more: object = {}) => ({ picture: "laptop", area: { x: 0, y: 0, width, height }, ...more });

const lay = (slide: object, brand = acme, place = { number: 2, of: 7 }) => layOut(SlideSchema.parse({ id: "s", ...slide }), place, brand, pictures);
type Of<K extends Mark["kind"]> = Extract<Mark, { kind: K }>;
const every = <K extends Mark["kind"]>(laid: LaidOut, kind: K) => laid.slide.marks.filter((m): m is Of<K> => m.kind === kind);
const text = (m: Of<"words">) => m.pieces.map((p) => p.text).join("");
const said = (laid: LaidOut) => every(laid, "words").map(text);
const find = (laid: LaidOut, words: string) => every(laid, "words").find((m) => text(m) === words)!;

/** Where a line of words sits, from the top of its capitals to a little under the line they stand on. */
function boxOf(m: Of<"words">, brand = acme) {
  const width = brand.fonts[m.font as keyof SlideBrand["fonts"]].width(text(m), m.size, m.tracking);
  const left = m.anchor === "end" ? m.x - width : m.anchor === "middle" ? m.x - width / 2 : m.x;
  return { left, right: left + width, top: m.baseline - m.size * 0.7, bottom: m.baseline + m.size * 0.05 };
}

describe("nothing on a slide is cut off or runs into something else, whatever it says", () => {
  const most = (max: number, word = "bread ") => word.repeat(Math.ceil(max / word.length)).slice(0, max).trim();
  /** Each at the limit the data allows, but the first. */
  const wordings = {
    "a few words": { headline: "Start early.", line: "One line.", small: "Hi", short: "9" },
    "the most words": { headline: most(L.headline), line: most(L.line), small: most(L.label), short: most(L.figure, "12,3") },
    "one endless word": { headline: "x".repeat(L.headline), line: "y".repeat(L.line), small: "z".repeat(L.label), short: "8".repeat(L.figure) },
    "a line break after every word": { headline: most(L.headline, "ab\n"), line: most(L.line, "ab\n"), small: most(L.label, "ab\n"), short: "1" },
  };
  const brands = {
    "real fonts": acme,
    "a square logo and a long name": brandOf(poppins, inter, square, "The Acme Bakery, Coffee House, Bicycle Repair Shop and Lending Library of Nowhere in Particular"),
    "very wide letters and a wide logo": brandOf(letters(2), letters(2), wide),
    "very narrow letters": brandOf(letters(0.2), letters(0.2)),
  };
  const ringed = [
    cut(2880, 1800, { ring: { x: 0, y: 0, width: 300, height: 100 } }),
    cut(2880, 1800, { ring: { x: 2700, y: 1700, width: 180, height: 100 } }),
    cut(2000, 60, { ring: { x: 1900, y: 0, width: 100, height: 60 } }),
  ];
  const cuts = [...ringed, all("dot"), all("strip"), all("phone")];

  function slides({ headline, line, small, short }: (typeof wordings)["a few words"]): Record<string, object> {
    const words = { headline, line, note: small };
    const foot = { footLeft: small, footRight: small };
    const chart = (n: number, value: (i: number) => number) => ({ title: small, bars: Array.from({ length: n }, (_, i) => ({ label: small.slice(0, L.bar), value: value(i), partial: i === n - 1 })) });
    const numbers = (n: number) => ({ kind: "numbers", title: small.slice(0, L.big), line, figures: Array.from({ length: n }, () => ({ value: short, label: small })), ...foot });
    const kinds: Record<string, object> = {
      "a cover": { kind: "cover", ...words },
      words: { kind: "words", ...words },
      points: { kind: "words", ...words, points: Array.from({ length: L.points }, () => line.slice(0, L.point)) },
      "a chart of noughts": { ...numbers(0), chart: chart(L.bars, () => 0) },
      "the last slide": { kind: "close", headline, line, ask: line, more: { title: small, line }, ...foot },
      "a short last slide": { kind: "close", headline },
    };
    cuts.forEach((c, i) => {
      kinds[`a cover with picture ${i}`] = { kind: "cover", ...words, cut: c };
      kinds[`a phone with picture ${i}`] = { kind: "phone", ...words, cut: c };
      kinds[`picture ${i}`] = { kind: "screens", ...words, cuts: [c] };
      kinds[`picture ${i} and the next`] = { kind: "screens", ...words, cuts: [c, cuts[(i + 1) % cuts.length]] };
      kinds[`picture ${i} three times`] = { kind: "screens", ...words, cuts: [c, c, c] };
    });
    for (let n = 0; n <= L.figures; n++) {
      kinds[`${n} figures`] = numbers(n);
      kinds[`${n} figures and a chart`] = { ...numbers(n), chart: chart(2 + 2 * n, (i) => 10 ** i) };
    }
    return kinds;
  }

  /** What is wrong with a slide, in words. */
  function wrongWith(laid: LaidOut, brand: SlideBrand): string[] {
    const wrong: string[] = [];
    const lines = every(laid, "words").map((m) => ({ m, ...boxOf(m, brand) }));
    const [shown, boxes, bars] = [every(laid, "picture"), every(laid, "box"), every(laid, "bar")];
    const name = (l: (typeof lines)[number]) => `"${text(l.m).slice(0, 20)}" (${[l.left, l.top, l.right, l.bottom].map(Math.round).join(", ")})`;
    if (!lines.length) wrong.push("it says nothing");
    lines.forEach((a, i) => {
      // Only the small words at the foot go lower than the margin.
      if (!(a.m.size > 0 && a.left > 60 && a.right < W - 71.9 && a.top > 40 && a.bottom < (a.m.font === "caption" ? H - 50 : H - MARGIN))) wrong.push(`${name(a)} is outside`);
      for (const b of lines.slice(i + 1)) {
        if (a.right > b.left + 0.01 && b.right > a.left + 0.01 && a.bottom > b.top + 0.01 && b.bottom > a.top + 0.01) wrong.push(`${name(a)} runs into ${name(b)}`);
      }
      // A picture, a logo with its plate, a phone, a line between two things, a dot.
      for (const o of [...shown, ...boxes]) if (a.right > o.x && a.left < o.x + o.width && a.bottom > o.y && a.top < o.y + o.height) wrong.push(`${name(a)} is on a ${o.kind}`);
    });
    const order = laid.slide.marks.map((m) => m.kind);
    if (order.includes("ring") && order.indexOf("ring") < order.lastIndexOf("picture")) wrong.push("a picture hides a ring's glow");
    if (bars.some((b) => b.height > 3) && Math.max(...bars.map((b) => b.height)) < 199) wrong.push("the chart has no room");
    for (const r of every(laid, "ring")) if (r.x < 24 || r.x + r.width > W - 23.9 || r.y < 150 || r.y + r.height > H - 23.9) wrong.push(`a ring is cut: ${JSON.stringify(r)}`);
    for (const p of shown) if (p.x < 72 || p.y > H - 100) wrong.push(`a picture is out of sight at ${p.x}, ${p.y}`);
    for (const m of [...shown, ...bars, ...boxes]) if (![m.x, m.y, m.width, m.height].every((n) => Number.isFinite(n) && n > 0)) wrong.push(`${m.kind} ${m.x}, ${m.y}, ${m.width}, ${m.height}`);
    return wrong;
  }

  const cases = Object.entries(brands).flatMap(([name, brand]) => Object.entries(wordings).map(([words, w]) => [name, words, brand, w] as const));
  it.each(cases)("%s, %s", (_name, _words, brand, wording) => {
    const wrong = Object.entries(slides(wording)).flatMap(([kind, slide]) => wrongWith(lay(slide, brand), brand).map((what) => `${kind}: ${what}`));
    expect(wrong.slice(0, 10)).toEqual([]);
  });
});

describe("a slide somebody is still writing", () => {
  it.each([
    { kind: "cover", headline: "" },
    { kind: "screens", headline: "Two lists" },
    { kind: "phone", headline: "" },
    { kind: "numbers", title: "", figures: [{ value: "", label: "" }], chart: { title: "", bars: [] } },
    { kind: "numbers", title: "", figures: [{ value: "", label: "" }, { value: "4", label: "" }], chart: { title: "", bars: [{ label: "", value: 0 }] } },
    { kind: "words", headline: "", points: ["", "One"] },
    { kind: "close", headline: "", more: { title: "" } },
  ])("is drawn as far as it goes: %j", async (slide) => {
    const laid = lay(slide);
    expect([laid.missing, laid.gone]).toEqual([[], []]);
    const numbers = laid.slide.marks.flatMap((mark) => Object.values(mark)).filter((value) => typeof value === "number");
    expect(numbers.filter((value) => !Number.isFinite(value))).toEqual([]);
    expect((await sharp(await paintSlide(laid.slide, acme.fonts, 0.5)).metadata()).width).toBe(W / 2);
  });

  it("keeps no room for a chart with no bars yet", () => {
    const numbers = { kind: "numbers", title: "Day 1", figures: [{ value: "436", label: "Loaves" }] };
    expect(lay({ ...numbers, chart: { title: "A month", bars: [] } })).toEqual(lay(numbers));
  });
});

describe("the top of a slide", () => {
  const words = { kind: "words", headline: "Start early." };

  it("gives the slide's number, and asks people to swipe on a cover", () => {
    const corner = (slide: object, place?: { number: number; of: number }, brand = acme) => every(lay(slide, brand, place), "words").filter((m) => m.anchor === "end").map(text);
    expect(corner(words)).toEqual(["02 / 07"]);
    expect(corner(words, { number: 11, of: 12 })).toEqual(["11 / 12"]);
    // The bundled Inter has no arrow. Nobody typed one, so nobody hears about it.
    expect(corner({ ...words, kind: "cover" })).toEqual(["SWIPE"]);
    expect(lay({ ...words, kind: "cover" }).missing).toEqual([]);
    expect(corner({ ...words, kind: "cover" }, undefined, brandOf(letters(1), letters(1)))).toEqual(["SWIPE →"]);
    expect(corner(words, { number: 1, of: 1 })).toEqual([]);
    expect(corner({ ...words, corner: "Day 1" })).toEqual(["DAY 1"]);
    expect(corner({ ...words, corner: "" })).toEqual([]);
    // In the brand's own language, and with the arrow alone in one we have no word for.
    const cover = { ...words, kind: "cover" };
    const drawsAll = brandOf(letters(1), letters(1));
    expect(["de", "fr", "tr", "sv"].map((language) => corner(cover, undefined, { ...drawsAll, language })[0])).toEqual(["WISCHEN →", "FAITES GLISSER →", "KAYDIR →", "→"]);
    expect(corner(cover, undefined, { ...acme, language: "sv" })).toEqual([]);
  });

  it("writes the brand's name beside its logo, but not beside one wide enough to hold it", () => {
    expect(said(lay(words))[0]).toBe("Acme Bakery");
    const [beside] = every(lay(words, brandOf(poppins, inter, square)), "words");
    expect([text(beside!), beside!.x > MARGIN + 40]).toEqual(["Acme Bakery", true]);
    expect(said(lay(words, brandOf(poppins, inter, wide)))).not.toContain("Acme Bakery");
  });

  it("puts a logo that needs one on its plate, and keeps its shape", () => {
    const laid = lay(words, brandOf(poppins, inter, square));
    const [plate, logo] = [every(laid, "box")[0]!, every(laid, "picture")[0]!];
    expect(plate.fill).toBe("#ffffff");
    expect(logo.width).toBeCloseTo(logo.height);
    expect([plate.x < logo.x, plate.y < logo.y, plate.x + plate.width > logo.x + logo.width, plate.y + plate.height > logo.y + logo.height]).toEqual([true, true, true, true]);
    const [drawn] = every(lay(words, brandOf(poppins, inter, wide)), "picture");
    expect(drawn!.width / drawn!.height).toBeCloseTo(8);
  });
});

describe("a slide's words", () => {
  const headline = (of: string, kind = "words", brand = acme) => every(lay({ kind, headline: of }, brand), "words").filter((m) => m.font === "headline");

  it("colours the words between stars, and all of them the same when there are none", () => {
    expect(headline("Bake *fresh* daily")[0]!.pieces).toEqual([
      { text: "Bake ", color: looks.dark.ink },
      { text: "fresh", color: looks.dark.accent },
      { text: " daily", color: looks.dark.ink },
    ]);
    expect(headline("Bake it")[0]!.pieces).toEqual([{ text: "Bake it", color: looks.dark.ink }]);
    // One star alone is a star.
    expect(text(headline("5* rated")[0]!)).toBe("5* rated");
    // A black and white brand has no colour to give them, so the other words step back.
    const plain = { palette: [{ hex: "#101014" }, { hex: "#ffffff" }], accent: "#101014" };
    const brand = { ...acme, looks: { dark: lookFor(plain, "dark"), light: lookFor(plain, "light") } };
    expect(headline("Bake *it*", "words", brand)[0]!.pieces.map((p) => p.color)).toEqual([brand.looks.dark.soft, brand.looks.dark.ink]);
    expect(headline("Bake it", "words", brand)[0]!.pieces.map((p) => p.color)).toEqual([brand.looks.dark.ink]);
  });

  it("colours the right words when a line breaks inside them, or a line comes twice", () => {
    const lines = headline("Bread\nBread\n*Bread*");
    expect(lines.map((m) => m.pieces)).toEqual([[{ text: "Bread", color: looks.dark.ink }], [{ text: "Bread", color: looks.dark.ink }], [{ text: "Bread", color: looks.dark.accent }]]);
    const marked = headline("The bakery that *opens before the first train leaves the station* every day");
    expect(marked.length).toBeGreaterThan(2);
    expect(marked.flatMap((m) => m.pieces).filter((p) => p.color === looks.dark.accent).map((p) => p.text.trim()).join(" ")).toBe("opens before the first train leaves the station");
  });

  it("makes a headline's lines about as long as each other", () => {
    // "baked" would fit on the first line too.
    expect(headline("Every loaf is baked before six.").map(text)).toEqual(["Every loaf is", "baked before six."]);
  });

  it("keeps the line breaks a person typed, and never leaves one word alone at the end", () => {
    expect(headline("One\ntwo three").map(text)).toEqual(["One", "two three"]);
    // All but the last word would go on the first line.
    const line = "We bake every loaf before the sun is up and bring it round by breakfast";
    expect(said(lay({ kind: "screens", headline: "Hi", line, cuts: [all("laptop")] })).slice(-2)).toEqual(["We bake every loaf before the sun", "is up and bring it round by breakfast"]);
  });

  it("makes long words smaller instead of letting them run off", () => {
    const size = (of: string) => headline(of)[0]!.size;
    expect(size("Short.")).toBe(92);
    expect(size("A headline that says rather a lot more than most of them do, and then goes on a while longer than that")).toBeLessThan(92);
    expect(size("x".repeat(100))).toBeLessThan(60);
  });

  it("finishes, and draws no letter backwards, with a font whose widths make no sense", () => {
    for (const wide of [-1, 0, 1e9, Infinity, NaN]) {
      const laid = lay({ kind: "numbers", title: "Day 1", line: "So far", figures: [{ value: "9", label: "Staff" }] }, brandOf(letters(wide), letters(wide)));
      expect(every(laid, "words").every((m) => !(m.size < 0)), String(wide)).toBe(true);
    }
  });

  it("leaves out what the brand's fonts can't draw, and says which", () => {
    const laid = lay({ kind: "words", headline: "Fresh 🥐 bread", line: "日本 today", points: ["🥐"] }, brandOf(letters(0.5), letters(0.5)));
    expect(laid.missing.sort()).toEqual(["日", "本", "🥐"]);
    expect(said(laid)).toEqual(expect.arrayContaining(["Fresh bread", "today"]));
    expect(lay({ kind: "words", headline: "Fresh bread" }).missing).toEqual([]);
  });

  it("keeps an accent apart from the letter before it when a star stands between them", () => {
    // Without the star they would be read as one letter, and then not drawn as one.
    const laid = lay({ kind: "words", headline: "A *cafe*\u0301 day" });
    expect([text(every(laid, "words").find((m) => m.font === "headline")!), laid.missing]).toEqual(["A cafe day", ["\u0301"]]);
    expect(lay({ kind: "words", headline: "A *cafe\u0301* day" }).missing).toEqual([]);
  });

  it("ends a line of Japanese after a word, and never leaves one alone at the end", () => {
    const any: SlideFont = { ...letters(1), missing: () => [] };
    const japanese = { ...brandOf(any, any), language: "ja" };
    const body = (line: string) => every(lay({ kind: "screens", headline: "毎朝", line, cuts: [all("laptop")] }, japanese), "words").filter((m) => m.font === "body").map(text);
    // 29 letters fit on a line, so all but the last word would go on the first.
    expect(body("毎朝四時に起きて、焼きたてのパンを近所の皆さまにお届けします。")).toEqual(["毎朝四時に起きて、焼きたてのパンを", "近所の皆さまにお届けします。"]);
    // With two words left for the last line, it stays as it falls.
    expect(body("毎朝四時に起きて、焼きたてのパンを近所の皆さまにいつもの笑顔でお届けします。")).toEqual(["毎朝四時に起きて、焼きたてのパンを近所の皆さまにいつもの", "笑顔でお届けします。"]);
    // A full stop of its own ends a sentence there, so a marked one after it stands apart.
    const gap = (of: string) => every(lay({ kind: "cover", headline: of }, japanese), "words").filter((m) => m.font === "headline").map((m) => m.baseline).reduce((a, b) => b - a);
    expect(gap("毎朝。\n*毎日*") - gap("毎朝。\n毎日")).toBeCloseTo(14);
  });

  it("numbers its points, and breaks their lines itself", () => {
    const laid = lay({ kind: "words", headline: "Three things", points: ["Flour", "Water\nfrom the well", "Salt"] });
    expect(said(laid).slice(3)).toEqual(["1", "Flour", "2", "Water from the well", "3", "Salt"]);
    expect(every(laid, "box")).toHaveLength(3);
  });

  it("says little in larger letters, and as much as fits in the usual ones", () => {
    const sizes = (...points: string[]) => {
      const laid = lay({ kind: "words", headline: "Three things", line: "All from nearby.", points });
      return [find(laid, "Three things").size, find(laid, "All from nearby.").size, find(laid, points[0]!).size].map(Math.round);
    };
    const [few, many] = [sizes("Flour", "Water", "Salt"), sizes("Flour", ...Array.from({ length: 4 }, () => "Water from the well behind the bakery, and nothing that comes in a bag or a bottle from anywhere else"))];
    expect(few).toEqual([92, 42, 49]);
    expect([many[0]! <= 74, many[1], many[2]! <= 36]).toEqual([true, 31, true]);
    const alone = (line: string, headline = "We knead by hand.") => every(lay({ kind: "words", headline, line }), "words").find((m) => m.font === "body")!.size;
    expect([alone("Every loaf."), alone("Every loaf of the day, from the first to the last. ".repeat(4).trim(), "We\nknead\nby\nhand\nhere.")].map(Math.round)).toEqual([42, 31]);
  });

  it("never lets the words under a long headline outgrow it", () => {
    const long = "We bake bread for the whole street before it wakes up, and carry it round to every door by hand, ".repeat(2).slice(0, 140).trim();
    for (const points of [["Flour"], []]) for (const line of ["", "All from nearby.", "All of it comes from nearby. ".repeat(9).trim()]) {
      const sizes = every(lay({ kind: "words", headline: long, line, points }), "words").slice(1);
      const head = Math.max(...sizes.filter((m) => m.font === "headline").map((m) => m.size));
      const under = sizes.filter((m) => m.font === "body" || m.font === "figure").map((m) => m.size);
      expect(head, `${points.length} points, ${line.length} letters`).toBeGreaterThanOrEqual(Math.max(0, ...under) * 1.15);
    }
  });

  it("puts a dot before a small note, and stands a cover's marked sentence a little apart", () => {
    const laid = lay({ kind: "words", headline: "Hi", note: "Acme is made up." });
    const [dot] = every(laid, "box");
    expect([dot!.x, dot!.fill]).toEqual([72, looks.dark.accent]);
    expect(find(laid, "Acme is made up.").baseline - (dot!.y + 4.5)).toBeCloseTo(7, 0);
    const gap = (of: string) => headline(of, "cover").map((m) => m.baseline).reduce((a, b) => b - a);
    expect(gap("Start early.\n*Bake daily.*") - gap("Start early.\nBake daily.")).toBeCloseTo(14);
    expect(gap("Start\n*early.*")).toBeCloseTo(gap("Start\nearly."));
  });
});

describe("a slide's pictures", () => {
  const words = { headline: "Every order in one place", line: "And nothing to add up." };
  const placed = (cuts: object[], more: object = {}) => every(lay({ kind: "screens", ...words, cuts, ...more }), "picture");

  it("goes across the slide, and never blows a small part up too much", () => {
    const [one] = placed([cut(1400, 800)]);
    expect([one!.x, one!.width]).toEqual([72, 936]);
    // The page showed this one 200 wide.
    const [small] = placed([cut(400, 200)]);
    expect([small!.x, Math.round(small!.width)]).toEqual([72, 470]);
    expect([small!.fade, placed([cut(400, 200, { fade: true })])[0]!.fade]).toEqual([undefined, true]);
  });

  it("puts a second, narrower one on the right, unless the slide says which side", () => {
    const right = (p: Of<"picture">) => p.x + p.width;
    const [first, second] = placed([cut(1400, 500), cut(500, 200)]);
    expect([first!.x, Math.round(right(second!))]).toEqual([72, 1008]);
    expect(second!.y).toBeCloseTo(first!.y + first!.height + 40);
    expect(placed([cut(1400, 500), cut(500, 200, { side: "left" })])[1]!.x).toBe(72);
    expect(right(placed([cut(500, 200, { side: "right" })])[0]!)).toBeCloseTo(1008);
  });

  it("puts tall ones side by side, where more of them shows", () => {
    const [a, b] = placed([all("phone"), all("phone")]);
    expect(a!.y).toBe(b!.y);
    expect([a!.x, Math.round(b!.x + b!.width)]).toEqual([72, 1008]);
    // Both a little smaller, so that all of them shows.
    expect(a!.y + a!.height).toBeCloseTo(H - 72);
  });

  it("makes pictures a little smaller when that is all it takes, and otherwise lets the last run off the bottom", () => {
    const bottom = (p: Of<"picture">) => p.y + p.height;
    const [near] = placed([cut(1400, 1450)]);
    expect(near!.width).toBeLessThan(936);
    expect(bottom(near!)).toBeCloseTo(H - 72);
    const long = placed([cut(1400, 700), cut(1400, 1800)]);
    expect(bottom(long[0]!)).toBeLessThan(long[1]!.y);
    expect(bottom(long[1]!)).toBeGreaterThan(H);
    expect(H - long[1]!.y).toBeGreaterThanOrEqual(240);
    expect(long[1]!.runsOff).toEqual({ right: false, bottom: true });
  });

  it("runs a cover's picture off the right and the bottom, and stands a shallow one on the bottom", () => {
    const [full] = every(lay({ kind: "cover", ...words, cut: cut(1800, 1600) }), "picture");
    expect([full!.y, full!.x + full!.width, full!.runsOff]).toEqual([770, W, { right: true, bottom: true }]);
    const [shallow] = every(lay({ kind: "cover", ...words, cut: cut(1800, 600) }), "picture");
    expect(shallow!.y + shallow!.height).toBeCloseTo(H);
    expect(shallow!.y).toBeGreaterThan(full!.y);
  });

  it("stands a phone lower when its picture is short, so its screen is never half empty", () => {
    const screen = (c: object) => every(lay({ kind: "phone", ...words, cut: c }), "picture")[0]!;
    expect(screen(all("phone")).y + screen(all("phone")).height).toBeGreaterThan(H);
    const short = screen({ picture: "phone", area: { x: 0, y: 0, width: 1170, height: 900 } });
    expect(short.y + short.height).toBeCloseTo(H);
  });

  it("says its data is made up when a picture's is, in the brand's language, unless somebody said it in their own words", () => {
    const shot = new Map([...pictures, ["laptop", { ...picture(2880, 1800), madeUp: true }]]);
    const saidOn = (slide: object, language = "en", from = shot) => said(layOut(SlideSchema.parse({ id: "s", ...words, ...slide }), { number: 2, of: 7 }, { ...acme, language }, from));
    for (const slide of [{ kind: "screens", cuts: [cut(1400, 800)] }, { kind: "cover", cut: cut(1400, 800) }, { kind: "phone", cut: cut(1400, 800) }]) {
      expect(saidOn(slide)).toContain("Made-up data");
      expect(saidOn(slide, "fr")).toContain("Données fictives");
      expect(saidOn(slide, "sw")).toContain("Made-up data");
      const own = saidOn({ ...slide, note: "Acme is made up." });
      expect([own.includes("Acme is made up."), own.includes("Made-up data")]).toEqual([true, false]);
      expect(saidOn(slide, "en", pictures)).not.toContain("Made-up data");
    }
    // Only for a picture the slide shows.
    expect(saidOn({ kind: "screens", cuts: [all("phone")] })).not.toContain("Made-up data");
    expect(saidOn({ kind: "screens" })).not.toContain("Made-up data");
    expect(Object.keys(MADE_UP).sort()).toEqual(Object.keys(SWIPE).sort());
  });

  it("says which pictures are gone, and gives the words the slide when none is left", () => {
    const gone = { picture: "deleted", area: { x: 0, y: 0, width: 10, height: 10 } };
    const some = lay({ kind: "screens", ...words, cuts: [gone, cut(1400, 500)] });
    expect([some.gone, every(some, "picture").length]).toEqual([["deleted"], 1]);
    for (const slide of [{ kind: "cover", cut: gone }, { kind: "phone", cut: gone }, { kind: "screens", cuts: [gone] }]) {
      const laid = lay({ ...words, ...slide });
      expect([laid.gone, every(laid, "picture"), every(laid, "box")]).toEqual([["deleted"], [], []]);
      expect(find(laid, words.line).baseline).toBeGreaterThan(500);
    }
  });
});

describe("a slide of numbers", () => {
  const figures = [{ value: "436", label: "Loaves\nbaked" }, { value: "£4.2k", label: "Taken" }, { value: "9", label: "Staff" }];
  const bars = [{ label: "Jan", value: 0 }, { label: "Feb", value: 1200 }, { label: "Mar", value: 600, partial: true }];
  const numbers = (more: object) => lay({ kind: "numbers", title: "Day 1", ...more });

  it("sets its figures in a row with a line between two, over a chart that goes down to the foot", () => {
    const laid = numbers({ figures, chart: { title: "Loaves a month", bars }, footLeft: "acme.example" });
    const row = figures.map((f) => find(laid, f.value));
    expect(new Set(row.map((m) => m.baseline)).size).toBe(1);
    expect(every(laid, "box").filter((b) => b.width === 2)).toHaveLength(2);
    expect(said(laid)).toEqual(expect.arrayContaining(["LOAVES", "BAKED", "TAKEN"]));
    const base = Math.max(...every(laid, "bar").map((b) => b.y + b.height));
    expect(base).toBeCloseTo(H - 124 - 36);
    expect(find(laid, "acme.example").baseline).toBeGreaterThan(base);
    // Only the last slide signs its foot with a dot.
    expect(every(numbers({ footRight: "1 Feb" }), "box").some((b) => b.width === 9)).toBe(false);
  });

  it("draws bars as tall as their numbers, and stripes on one still being counted", () => {
    const laid = numbers({ chart: { title: "Loaves a month", bars } });
    const [none, most, half] = every(laid, "bar");
    expect(half!.height / most!.height).toBeCloseTo(0.5);
    expect([none!.height, none!.fill]).toEqual([3, looks.light.rule]);
    expect([most!.stripe, half!.stripe]).toEqual([undefined, looks.light.stripe]);
    expect(said(laid)).toEqual(expect.arrayContaining(["0", "1,200", "600*", "JAN", "FEB", "MAR"]));
  });

  it("writes a bar's number the way the person wants it", () => {
    const shown = (display: string) => said(numbers({ chart: { title: "Sales", bars: [{ label: "Jan", value: 4200, display }, bars[1]] } }));
    expect(shown("£4.2k")).toContain("£4.2k");
    expect(shown("")).toContain("4,200"); // cleared, so it goes back to the number
  });

  it("writes numbers and capitals as the brand's language does", () => {
    const wide = brandOf(letters(0.5), letters(0.5));
    const written = (language: string, label: string) => said(lay({ kind: "numbers", title: "Day 1", figures: [{ value: "9", label }], chart: { title: label, bars } }, { ...wide, language }));
    expect(written("de", "Straße")).toEqual(expect.arrayContaining(["STRASSE", "1.200"]));
    expect(written("tr", "istanbul")).toContain("İSTANBUL");
    expect(written("en", "istanbul")).toContain("ISTANBUL");
    // Bengali and Marathi have digits of their own, and hardly a brand's font draws them.
    for (const language of ["bn", "mr"]) expect(written(language, "Day")).toContain("1,200");
    // Georgian has capitals, but hardly a font draws them.
    expect(written("en", "Day მარტი 1")).toContain("DAY მარტი 1");
  });

  it("makes figures larger when there is no chart, two to a row once there are three", () => {
    const at = (count: number) => figures.slice(0, count).map((f) => find(numbers({ figures: figures.slice(0, count) }), f.value));
    expect(new Set(at(2).map((m) => m.x))).toEqual(new Set([72]));
    const three = at(3);
    expect(new Set(three.map((m) => m.size)).size).toBe(1);
    expect(three[0]!.baseline).toBe(three[1]!.baseline);
    expect(three[2]!.baseline).toBeGreaterThan(three[0]!.baseline);
    expect(at(1)[0]!.size).toBeGreaterThan(at(2)[0]!.size);
    expect(at(2)[0]!.size).toBeGreaterThan(three[0]!.size);
  });
});

describe("the last slide", () => {
  const last = { kind: "close", headline: "Come and try it.", line: "Open from six.", ask: "Order at acme.example", more: { title: "Or call in", line: "Any day but Monday." }, footLeft: "Acme", footRight: "acme.example" };

  it("asks in the accent colour, and puts the second thing under a line", () => {
    const laid = lay(last, brandOf(poppins, inter, square));
    expect(find(laid, last.ask).pieces[0]!.color).toBe(looks.dark.accent);
    const rule = every(laid, "box").find((b) => b.height === 2)!;
    expect(find(laid, last.ask).baseline).toBeLessThan(rule.y);
    expect(find(laid, "Or call in").baseline).toBeGreaterThan(rule.y);
    expect(every(lay({ ...last, more: undefined }), "box").some((b) => b.height === 2)).toBe(false);
  });

  it("shows the logo large, and signs the foot with a dot", () => {
    const [small, large] = every(lay(last, brandOf(poppins, inter, square)), "picture");
    expect(large!.width).toBeGreaterThan(small!.width * 2.5);
    const dot = every(lay(last), "box").find((b) => b.width === 9)!;
    expect(dot.fill).toBe(looks.dark.accent);
    expect(dot.x + dot.width).toBeLessThan(boxOf(every(lay(last), "words").at(-1)!).left);
  });
});

it("uses a light ground for numbers and a dark one for the rest, unless a slide says so", () => {
  const ground = (slide: object) => lay({ headline: "Hi", title: "Hi", ...slide }).slide.ground;
  expect([ground({ kind: "numbers" }), ground({ kind: "words" }), ground({ kind: "close" })]).toEqual([looks.light.ground, looks.dark.ground, looks.dark.ground]);
  expect([ground({ kind: "numbers", tone: "dark" }), ground({ kind: "words", tone: "light" })]).toEqual([looks.dark.ground, looks.light.ground]);
});

it("lays out slides the painter can draw", async () => {
  const image = new Uint8Array(await sharp({ create: { width: 300, height: 600, channels: 3, background: "#33aa77" } }).png().toBuffer());
  const shown = new Map([["shot", { image, width: 300, height: 600, density: 1 }]]);
  const shot = { picture: "shot", area: { x: 0, y: 0, width: 300, height: 600 }, ring: { x: 40, y: 40, width: 100, height: 60 } };
  const logo: Logo = { image, width: 300, height: 600, plate: "#ffffff" };
  const slides = [
    { kind: "cover", headline: "Hi *there*", cut: shot },
    { kind: "screens", headline: "Hi", cuts: [shot, { ...shot, fade: true }] },
    { kind: "phone", headline: "Hi", cut: shot },
    { kind: "numbers", title: "42", figures: [{ value: "9", label: "Staff" }], chart: { title: "Sales", bars: [{ label: "A", value: 1 }, { label: "B", value: 2, partial: true }] } },
    { kind: "words", headline: "Hi", points: ["One"] },
    { kind: "close", headline: "Hi", ask: "Come in" },
  ];
  for (const slide of slides) {
    const laid = layOut(SlideSchema.parse({ id: "s", ...slide }), { number: 1, of: 6 }, brandOf(poppins, inter, logo), shown);
    const { width, height } = await sharp(await paintSlide(laid.slide, acme.fonts, 0.25)).metadata();
    expect([slide.kind, width, height]).toEqual([slide.kind, 270, 338]);
  }
});
