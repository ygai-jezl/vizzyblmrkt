import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LookView } from "@/lib/raise/docs/adminApi";
import { LOOK_WORDS, STUDIO_WORDS } from "@/lib/raise/docs/words";
import { LookPanel } from "./LookPanel";

/** The Look panel with a look the switch hides (RAISE_DECK_LOOKS_ENABLED off): shown, never offered. */

const view = (key: string, choices: LookView["choices"]): LookView => ({ key, label: key, choices, defaultKey: "clean" });
const draw = (look: LookView) =>
  renderToStaticMarkup(createElement(LookPanel, { look, brandHref: "/admin/brand", canEdit: true, dirty: false, busy: false, onApply: () => {} })).replace(/&#x27;/g, "'");
const clean = { key: "clean", ...LOOK_WORDS.clean, offered: true };
/** One input's tag, whatever order its attributes come in. */
const input = (html: string, match: string) => html.match(/<input[^>]*>/g)?.find((t) => t.includes(match)) ?? "";

describe("the Look panel", () => {
  it("shows a deck's hidden look as its own but can't pick it, use it or make it the default", () => {
    const html = draw(view("dark", [clean, { key: "dark", ...LOOK_WORDS.dark, offered: false }]));
    expect(input(html, 'value="dark"')).toContain('disabled=""');
    expect(input(html, 'value="clean"')).not.toContain("disabled");
    expect(html).toContain(STUDIO_WORDS.lookHidden);
    expect(input(html, 'type="checkbox"')).toContain('disabled=""');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Use this look<\/button>/);
  });

  it("offers every look it lists when all are offered", () => {
    const html = draw(view("clean", [clean, { key: "dark", ...LOOK_WORDS.dark, offered: true }]));
    expect(input(html, 'value="dark"')).not.toContain("disabled");
    expect(html).not.toContain(STUDIO_WORDS.lookHidden);
  });
});
