import type { SlideFont } from "@/lib/carousel/draw/fonts";
import { paintSlide, type Mark, type Slide } from "@/lib/carousel/draw/paint";

/**
 * The slide the check draws: a headline in two colours, two cuts from a screen the size a real one
 * is, a ring with its glow, shadows and a fade. Everything that takes time or memory, for two
 * made-up brands with nothing in common.
 */

export interface CheckBrand {
  name: string;
  title: string;
  body: string;
  ground: string;
  ink: string;
  soft: string;
  accent: string;
  glow: boolean;
}

export const CHECK_BRANDS: Record<"1" | "2", CheckBrand> = {
  "1": { name: "Acme Studio", title: "Unbounded", body: "Geist", ground: "#0b0b0c", ink: "#ffffff", soft: "#a1a1a8", accent: "#f5b945", glow: true },
  "2": { name: "Acme Bakery", title: "Fraunces", body: "Work Sans", ground: "#f6efe2", ink: "#1f3b2d", soft: "#4a6255", accent: "#c4532d", glow: false },
};

export type CheckFonts = { title: SlideFont; body: SlideFont };

const ROWS = [
  ["How we price a sourdough", 64],
  ["Five things we got wrong", 41],
  ["The tools behind our week", 27],
  ["What 100 customers told us", 18],
] as const;

/** A made-up screen of an app, 1440 by 900 at two pixels each, as a browser would save it. */
export function checkScreen(fonts: CheckFonts, accent: string): Promise<Buffer> {
  const text = (words: string, x: number, baseline: number, size: number, color = "#1c1c1f", font: "title" | "body" = "body"): Mark => ({
    kind: "words",
    font,
    size,
    x,
    baseline,
    pieces: [{ text: words, color }],
  });
  const marks: Mark[] = [
    { kind: "box", x: 0, y: 0, width: 240, height: 900, fill: "#f4f4f5" },
    ...["Home", "Posts", "People", "Results"].map((w, i) => text(w, 32, 120 + i * 44, 16, i === 1 ? "#1c1c1f" : "#6b6b73")),
    text("Posts and what they brought", 288, 96, 30, "#1c1c1f", "title"),
    { kind: "box", x: 288, y: 140, width: 720, height: 392, radius: 16, fill: "#ffffff", line: { color: "#e4e4e7", width: 1 } },
    text("Post", 320, 184, 14, "#6b6b73"),
    text("Sign-ups", 880, 184, 14, "#6b6b73"),
    ...ROWS.flatMap(([title, count], i): Mark[] => [
      { kind: "box", x: 288, y: 208 + i * 80, width: 720, height: 1, fill: "#e4e4e7" },
      text(title, 320, 256 + i * 80, 20),
      { kind: "box", x: 660, y: 240 + i * 80, width: count * 3, height: 16, radius: 8, fill: accent },
      text(String(count), 900, 256 + i * 80, 20),
    ]),
    { kind: "box", x: 1040, y: 140, width: 360, height: 640, radius: 16, fill: "#ffffff", line: { color: "#e4e4e7", width: 1 } },
    text("By week", 1072, 184, 14, "#6b6b73"),
    ...[90, 150, 120, 210, 260, 330].map((h, i): Mark => ({ kind: "box", x: 1080 + i * 50, y: 560 - h, width: 32, height: h, radius: 6, fill: accent })),
  ];
  return paintSlide({ width: 1440, height: 900, ground: "#fafafa", marks }, fonts, 2);
}

export function checkSlide(brand: CheckBrand, fonts: CheckFonts, screen: Uint8Array): Slide {
  const [width, height, margin] = [1080, 1350, 72];
  const inside = width - 2 * margin;
  const lines = [
    [{ text: "See which posts", color: brand.ink }],
    [
      { text: "bring ", color: brand.ink },
      { text: "sign-ups.", color: brand.accent },
    ],
  ];
  const longest = Math.max(...lines.map((pieces) => fonts.title.width(pieces.map((p) => p.text).join(""), 1, -0.03)));
  const size = Math.min(84, inside / longest);
  const small = { kind: "words", font: "body", size: 22, baseline: 82 } as const;
  const shows = { left: 288, top: 140, width: 720, height: 392 };
  const zoom = inside / shows.width;
  const second = { left: 1040, top: 140, width: 360, height: 640 };
  const cut = (c: typeof shows) => ({ left: c.left * 2, top: c.top * 2, width: c.width * 2, height: c.height * 2 });

  return {
    width,
    height,
    ground: brand.ground,
    dots: { color: brand.ink, opacity: 0.05 },
    marks: [
      ...(brand.glow ? [{ kind: "glow", x: 540, y: 1100, radius: 750, color: brand.accent, opacity: 0.13 } as const] : []),
      { ...small, x: margin, pieces: [{ text: brand.name, color: brand.ink }] },
      { ...small, x: width - margin, anchor: "end", tracking: 0.06, pieces: [{ text: "02 / 07", color: brand.soft }] },
      ...lines.map((pieces, i): Mark => ({ kind: "words", font: "title", size, x: margin, baseline: 220 + i * size * 1.06, tracking: -0.03, pieces })),
      ...["Every post, and the people it brought.", "No spreadsheet, and nothing to set up."].map(
        (words, i): Mark => ({ kind: "words", font: "body", size: 31, x: margin, baseline: 380 + i * 43, pieces: [{ text: words, color: brand.soft }] }),
      ),
      { kind: "picture", image: screen, cut: cut(shows), x: margin, y: 480, width: inside, height: shows.height * zoom, radius: 22, shadow: 0.55 },
      { kind: "picture", image: screen, cut: cut(second), x: 400, y: 1040, width: 608, height: 1080, radius: 22, shadow: 0.55, fade: true },
      { kind: "ring", x: margin + 360 * zoom, y: 480 + 72 * zoom, width: 300 * zoom, height: 72 * zoom, color: brand.accent },
    ],
  };
}
