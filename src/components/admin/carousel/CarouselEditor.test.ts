import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CAROUSEL_LIMITS as L, type Carousel, type CarouselSlide } from "@/lib/carousel/types";
import { CHECK_WORDS, CHOOSE_WORDS, EDITOR_WORDS as W, FIELD_WORDS, FILE_WORDS } from "@/lib/carousel/words";
import { CarouselCard } from "./CarouselCard";
import { CarouselPreview } from "./CarouselPreview";
import { PictureChooser } from "./PictureChooser";
import type { EditorPicture } from "./pictures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
const { CarouselEditor } = await import("./CarouselEditor");

/** The carousel editor as it opens, before anything is drawn. What it does from there is in editing.test.ts, saver, looker, edit and SlideFields. */

const slides = (count: number): CarouselSlide[] => Array.from({ length: count }, (_, i) => ({ id: `s${i}`, kind: "words", headline: `Slide says ${i + 1}`, points: [] }));
const editor = (props: Partial<ComponentProps<typeof CarouselEditor>> = {}) =>
  renderToStaticMarkup(createElement(CarouselEditor, { workspaceId: "ws_1", planId: "plan_1", nodeId: "hub", start: { title: "Bread", slides: slides(3) }, saved: true, version: 4, approved: false, body: "Words.", pictures: [], ...props }));
/** The button people know by this name, by its label or its text. */
const button = (html: string, name: string) => [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map(([b]) => b).find((b) => b.includes(`aria-label="${name}"`) || b.replace(/<[^>]+>/g, "") === name)!;
const off = (html: string, name: string) => / disabled=""/.test(button(html, name));

describe("the carousel editor", () => {
  it("opens on the first slide, with every slide in order and what it says for people who can't see it", () => {
    const html = editor();
    expect(html).toContain(`value="Bread"`);
    expect(html).toContain(`href="/admin/workspace/ws_1/create/plan_1"`);
    expect([...html.matchAll(/aria-label="(Slide \d of 3\. [^"]*)" aria-current="(\w+)"/g)].map(([, says, now]) => [says, now])).toEqual([
      ["Slide 1 of 3. Slide says 1", "true"], ["Slide 2 of 3. Slide says 2", "false"], ["Slide 3 of 3. Slide says 3", "false"],
    ]);
    expect([off(html, W.earlier), off(html, W.later), off(html, W.undo), off(html, W.redo), off(html, FILE_WORDS.preview), off(html, FILE_WORDS.download)]).toEqual([true, false, true, true, false, false]);
    expect(html).toContain(W.saved);
  });

  it("says that a first carousel isn't saved yet, and that changing an approved one takes the approval back", () => {
    // Version 5 is the one that took every slide away: what's on screen is a new start.
    for (const version of [0, 5]) expect(editor({ version, saved: false })).toContain(W.notSavedYet);
    expect(editor({ approved: true })).toContain(W.approved);
    expect(editor()).not.toContain(W.approved);
  });

  it("holds no more slides than LinkedIn posts should", () => {
    const full = editor({ start: { title: "", slides: slides(L.slides) } });
    expect([off(full, W.add), off(full, W.copy), off(full, W.remove)]).toEqual([true, true, false]);
    expect(full).toContain(W.full(L.slides));
    expect([off(editor(), W.add), off(editor(), W.copy)]).toEqual([false, false]);
  });

  it("marks the slides that aren't finished, for people who see them and people who don't", () => {
    const html = editor({ start: { title: "Bread", slides: [slides(1)[0]!, { id: "p", kind: "screens", headline: "Look", cuts: [] }] } });
    expect([button(html, `Slide 2 of 2. Look. ${CHECK_WORDS.slideLeft}`), html.split(`title="${CHECK_WORDS.slideLeft}"`).length - 1]).toEqual([expect.any(String), 1]);
    expect(button(html, "Slide 1 of 2. Slide says 1")).toBeTruthy();
  });

  it("reads a slide out with one stop after each thing it says", () => {
    const html = editor({ start: { title: "Bread", slides: [{ id: "q", kind: "words", headline: "Who bakes it?", line: "We do. Every night.", points: ["By six", "“Still warm.”"] }] } });
    expect(button(html, "Slide 1 of 1. Who bakes it? We do. Every night. By six. “Still warm.”")).toBeTruthy();
  });

  it("still opens when its slides were all taken away", () => {
    const html = editor({ start: { title: "Bread", slides: [] } });
    expect(html).toContain(W.none);
    expect([off(html, FILE_WORDS.preview), off(html, FILE_WORDS.download)]).toEqual([true, true]);
    expect(html).not.toContain(FIELD_WORDS.headline);
  });
});

describe("the card on a LinkedIn post", () => {
  const card = (carousel?: Carousel | null, channel = "linkedin") => renderToStaticMarkup(createElement(CarouselCard, { node: { channel, carousel }, onOpen: () => {} }));
  it("offers a first carousel, or opens the one it has", () => {
    const started = { version: 3, title: "", slides: slides(2) };
    expect([W.make, W.open].map((name) => !!button(card(started), name))).toEqual([false, true]);
    expect(card(started).replaceAll("&#x27;", "'")).toContain(`${W.cardHas(2)} ${W.cardPosting}`);
    expect(card()).not.toContain("schedule");
    for (const none of [card(), card(null), card({ ...started, slides: [] }), card(started, "x")]) expect([W.make, W.open].map((name) => !!button(none, name))).toEqual([true, false]);
  });
});

describe("choosing a picture", () => {
  const choose = (pictures: EditorPicture[] | null) => renderToStaticMarkup(createElement(PictureChooser, { pictures, onPick: () => {}, onAdded: () => {}, onClose: () => {} })).replaceAll("&#x27;", "'");
  it("shows the brand's screenshots, marks the ones with made-up data, and says when there are none or they can't be opened", () => {
    const html = choose([{ id: "p 1", title: "People", kind: "screenshot", shows: "Five sign-ups", madeUp: true }, { id: "g", title: "Our loaf", kind: "graphic" }]);
    expect(html).toContain(`src="/api/admin/brand-kit/assets/p%201/file"`);
    expect([html.includes("People"), html.includes("Made-up data"), html.includes("Our loaf")]).toEqual([true, true, false]);
    expect(choose([])).toContain(CHOOSE_WORDS.noScreenshots);
    expect(choose(null)).toContain(CHOOSE_WORDS.cantList);
    expect(choose(null)).not.toContain(CHOOSE_WORDS.noScreenshots);
  });
});

describe("the preview", () => {
  const preview = (body: string) => renderToStaticMarkup(createElement(CarouselPreview, { body, words: { title: "Bread", slides: slides(2) }, looks: { slides: new Map(), logos: {}, brand: [] }, onClose: () => {} }));
  it("shows the post's first words as people meet them, and the first slide with a way to the next", () => {
    const html = preview(`First line.\n${"More words here. ".repeat(40)}`);
    expect([html.includes("First line."), html.includes(FILE_WORDS.seeMore), html.includes(W.slide(1, 2))]).toEqual([true, true, true]);
    expect([off(html, FILE_WORDS.previous), off(html, FILE_WORDS.next)]).toEqual([true, false]);
    expect(preview("Short.")).not.toContain(FILE_WORDS.seeMore);
    expect(preview(" ")).toContain(FILE_WORDS.noPost);
  });
});
