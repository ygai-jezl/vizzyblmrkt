import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button, Toggle } from "@/components/admin/connect/ui";
import { asKind, emptySlide, KINDS, type Tried } from "@/lib/carousel/edit";
import { cutsOn, SlideSchema, type CarouselSlide, type Cut } from "@/lib/carousel/types";
import { FIELD_WORDS as W, KIND_WORDS } from "@/lib/carousel/words";
import { Amount, amountOf, Choice, Item, Text } from "./fields";
import type { EditorPicture, Shelf } from "./pictures";
import { Kind, SlideFields } from "./SlideFields";
import { SlidePictures } from "./SlidePictures";

/** Whatever somebody can touch. The components between them only say where these go. */
const TOUCHED = new Set<unknown>([Text, Amount, Choice, Toggle, Button, Kind, SlidePictures]);
type Part = ReactElement<Record<string, never> & { children?: ReactNode; label?: string; name?: string; onChange: (value: unknown) => void; onClick: (e: object) => void; onRemove: () => void }>;
function* partsOf(tree: ReactNode): Generator<Part> {
  for (const node of Children.toArray(tree)) {
    if (!isValidElement(node)) continue;
    const part = node as Part;
    if (typeof part.type === "function" && !TOUCHED.has(part.type) && part.type !== Item) yield* partsOf((part.type as (props: unknown) => ReactNode)(part.props));
    else {
      yield part;
      yield* partsOf(part.props.children);
    }
  }
}

const shelfOf = (pictures: EditorPicture[]): Shelf => ({ pictures, show: null, covers: () => [], roomToCover: true, onCovers: () => {}, onAdded: () => {}, onMadeUp: () => {} });

/** Somebody at a slide's fields: finds a field by its label, and each change is there for the next. */
function at(slide: CarouselSlide, pictures: EditorPicture[] = []) {
  const it = {
    slide,
    /** What each change calls the text somebody typed in, for Undo. */
    typed: [] as (string | undefined)[],
    tried: new Map<string, Tried>(),
    parts: () => [...partsOf(createElement(SlideFields, { slide: it.slide, shelf: shelfOf(pictures), tried: it.tried, alt: "As Brand says", onChange: (make, typing) => ((it.slide = make(it.slide)), it.typed.push(typing)) }))],
    labels: () => it.parts().flatMap(({ props: { label } }) => label ?? []),
    fields: (label: string) => it.parts().filter(({ props }) => props.label === label),
    set: (label: string, value: unknown, nth = 0) => it.fields(label)[nth]!.props.onChange(value),
    press: (label: string) => it.parts().find((p) => p.type === Button && Children.toArray(p.props.children).includes(label))!.props.onClick({ currentTarget: {} }),
    takeAway: (name: string) => it.parts().find((p) => p.type === Item && p.props.name === name)!.props.onRemove(),
  };
  return it;
}

const area = { x: 0, y: 0, width: 100, height: 100 };
const cut = { picture: "people", area };
const common = { corner: "Part 1", alt: "The till", tone: "dark" as const };
const FULL: CarouselSlide[] = [
  { id: "a", kind: "cover", ...common, headline: "Bake", line: "Twice", note: "Made up", cut },
  { id: "b", kind: "screens", ...common, headline: "Watch", line: "Them", note: "Arrive", cuts: [cut] },
  { id: "c", kind: "phone", ...common, headline: "In", line: "Your", note: "Hand", cut },
  {
    id: "d", kind: "numbers", tone: "light", corner: "Week 4", title: "Day 1", line: "So far", footLeft: "Left", footRight: "Right",
    figures: [{ value: "436", label: "loaves", source: "The till" }, { value: "12", label: "shops", source: "The van" }],
    chart: { title: "A month", source: "The oven", bars: [{ label: "Oct", value: 3, display: "three" }, { label: "Nov", value: 5, partial: true }] },
  },
  { id: "e", kind: "words", tone: "light", corner: "Why", headline: "Slow", line: "Is good", note: "Really", points: ["Flour", "Water"] },
  { id: "f", kind: "close", tone: "dark", corner: "Now", headline: "Come", line: "By", ask: "Order", more: { title: "Ps", line: "We deliver" }, footLeft: "One", footRight: "Two" },
];
/** Every word and number on a slide, wherever it sits, without what isn't typed. */
const said = (value: unknown): string[] => (value && typeof value === "object" ? Object.entries(value).flatMap(([key, v]) => (["id", "kind", "tone", "cut", "cuts", "partial"].includes(key) ? [] : said(v))) : [String(value)]);

describe("the fields of a slide", () => {
  it.each(FULL.map((slide) => [slide.kind, slide] as const))("have a place for everything a slide of this kind says: %s", (_kind, slide) => {
    expect(SlideSchema.parse(slide)).toEqual(slide);
    const typed = at(slide).parts().filter((p) => p.type === Text || p.type === Amount).map(({ props }) => String((props as { value?: unknown }).value ?? ""));
    expect(typed.filter(Boolean).sort()).toEqual(said(slide).sort());
  });

  it.each(FULL.map((slide) => [slide.kind, slide] as const))("change one thing each, and nothing past what the slide can hold: %s", (_kind, slide) => {
    const count = at(slide).parts().filter((p) => p.type === Text).length;
    const changed = new Set<string>();
    const names = new Set<string>();
    for (let n = 0; n < count; n++) {
      const it = at(slide);
      const field = it.parts().filter((p) => p.type === Text)[n] as unknown as Part & { props: { most: number; value?: string } };
      field.props.onChange("x".repeat(field.props.most) as never);
      expect(SlideSchema.safeParse(it.slide).success, field.props.label).toBe(true);
      const [before, after] = [said(slide), said(it.slide)];
      expect([after.length, after.filter((v) => !before.includes(v))], field.props.label).toEqual([before.length + (field.props.value ? 0 : 1), ["x".repeat(field.props.most)]]);
      changed.add(JSON.stringify(it.slide));
      names.add(it.typed[0]!);
    }
    expect([changed.size, names.size, [...names].every(Boolean)]).toEqual([count, count, true]);
  });

  it("offer the six kinds, say what this one is for, and keep what the next one has a place for", () => {
    const it = at(FULL[1]!);
    for (const kind of KINDS) {
      const html = renderToStaticMarkup(createElement(SlideFields, { slide: emptySlide(kind), shelf: shelfOf([]), tried: new Map(), onChange: () => {} }));
      expect(html).toContain(KIND_WORDS[kind].about);
      expect([...html.matchAll(/aria-pressed="(\w+)"[^>]*>([^<]*)/g)].slice(0, 6).map(([, on, name]) => [name, on])).toEqual(KINDS.map((id) => [KIND_WORDS[id].name, String(id === kind)]));
    }
    const kinds = it.parts().find((p) => p.type === Kind)!.props as unknown as { slide: CarouselSlide; onChange: (slide: CarouselSlide) => void };
    kinds.onChange(asKind(kinds.slide, "cover"));
    expect(it.slide).toMatchObject({ id: "b", kind: "cover", headline: "Watch", cut });
  });

  it("change the slide as it is by then, so a picture that took a moment brings no old words back", () => {
    const it = at(FULL[1]!);
    const late = it.parts().find((p) => p.type === SlidePictures)!.props as unknown as { onChange: (make: (cuts: Cut[]) => Cut[]) => void };
    it.set(W.headline, "Written meanwhile");
    late.onChange((cuts) => [...cuts, { picture: "till", area }]);
    expect(it.slide).toMatchObject({ headline: "Written meanwhile", cuts: [cut, { picture: "till" }] });
    // Nor does it put a picture on a slide that has no place for one any more.
    it.slide = asKind(it.slide, "words");
    late.onChange((cuts) => [...cuts, cut]);
    expect(cutsOn(it.slide)).toEqual([]);
  });

  it("put pictures where their kind keeps them", () => {
    const other = { picture: "till", area };
    const choose = (slide: CarouselSlide, cuts: Cut[]) => {
      const it = at(slide);
      (it.parts().find((p) => p.type === SlidePictures)!.props.onChange as unknown as (make: () => Cut[]) => void)(() => cuts);
      return it.slide;
    };
    expect(choose(FULL[1]!, [cut, other])).toMatchObject({ cuts: [cut, other] });
    expect(choose(FULL[0]!, [other])).toMatchObject({ cut: other });
    expect(choose(FULL[2]!, [])).toEqual({ ...FULL[2], cut: undefined });
    for (const [n, shows] of [true, true, true, false, false, false].entries()) expect(at(FULL[n]!).parts().some((p) => p.type === SlidePictures)).toBe(shows);
  });

  it("add and take away numbers, bars and points, up to what fits", () => {
    const it = at(emptySlide("numbers", "n"));
    for (let n = 1; n < 4; n++) it.press(W.addFigure);
    expect([(it.slide as { figures: unknown[] }).figures.length, it.parts().some((p) => Children.toArray(p.props.children).includes(W.addFigure))]).toEqual([4, false]);
    it.set(W.value, "7", 2);
    it.takeAway(W.figure(1));
    expect(it.slide).toMatchObject({ figures: [{ value: "" }, { value: "7" }, { value: "" }] });
    it.press(W.addChart);
    it.press(W.addBar);
    it.set(W.barLabel, "Nov", 1);
    it.set(W.barValue, 5, 1);
    it.set(W.partial, true, 1);
    expect(it.slide).toMatchObject({ chart: { title: "", bars: [{ label: "", value: 0 }, { label: "Nov", value: 5, partial: true }] } });
    it.set(W.partial, false, 1);
    it.takeAway(W.bar(1));
    expect((it.slide as { chart: unknown }).chart).toEqual({ title: "", bars: [{ label: "Nov", value: 5, partial: undefined }] });
    it.takeAway(W.chart);
    expect((it.slide as { chart?: unknown }).chart).toBeUndefined();

    const words = at(emptySlide("words", "w"));
    for (let n = 0; n < 5; n++) words.press(W.addPoint);
    expect(words.parts().some((p) => Children.toArray(p.props.children).includes(W.addPoint))).toBe(false);
    words.set(W.point(5), "Salt");
    words.takeAway(W.point(2));
    expect(words.slide).toMatchObject({ points: ["", "", "", "Salt"] });
  });

  it("leave the usual look, corner and picture words alone until somebody says otherwise", () => {
    const it = at({ id: "a", kind: "cover", headline: "Bake", cut });
    const shown = (label: string) => it.fields(label)[0]!.props as unknown as { value?: string; checked?: boolean; disabled?: boolean; placeholder?: string };
    expect([shown(W.tone).value, shown(W.cornerNone).checked, shown(W.alt).placeholder]).toEqual(["usual", false, "As Brand says"]);
    it.set(W.tone, "light");
    it.set(W.cornerNone, true);
    expect(it.slide).toMatchObject({ tone: "light", corner: "" });
    expect(shown(W.corner).disabled).toBe(true);
    it.set(W.tone, "usual");
    it.set(W.cornerNone, false);
    it.set(W.alt, "Bread");
    it.set(W.alt, "");
    expect(it.slide).toEqual({ id: "a", kind: "cover", headline: "Bake", cut, tone: undefined, corner: undefined, alt: undefined });
    expect(at(emptySlide("words")).labels()).not.toContain(W.alt);
  });

  it("say why a slide mentions made-up data, only when its picture has some", () => {
    const hint = (madeUp: boolean) => (at({ id: "a", kind: "cover", headline: "", cut }, [{ id: "people", title: "People", kind: "screenshot", madeUp }]).fields(W.note)[0]!.props as { hint?: string }).hint;
    expect([hint(true), hint(false)]).toEqual([W.noteMadeUp, W.noteHint]);
  });

  it("drop one more thing when nothing is left of it", () => {
    const it = at(FULL[5]!);
    it.set(W.moreTitle, "");
    expect((it.slide as { more?: unknown }).more).toEqual({ title: "", line: "We deliver" });
    it.set(W.moreLine, "");
    expect((it.slide as { more?: unknown }).more).toBeUndefined();
    expect(it.labels()).not.toContain(W.moreLine);
  });
});

describe("a number somebody types", () => {
  it("is 0 until it is one a chart can show", () => {
    expect(["12", "3.5", "1e3", "", "-", "-4", "abc", "Infinity"].map(amountOf)).toEqual([12, 3.5, 1000, 0, 0, 0, 0, 0]);
  });
});
