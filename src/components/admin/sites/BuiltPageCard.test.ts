import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BuiltCard } from "@/lib/sites/built/card";
import { BUILT_CARD_WORDS as W, CHECKS_OLD_WORDS, checksCount } from "@/lib/sites/built/words";
import { BuiltPageCard } from "./BuiltPageCard";

// Page from your editor: nothing saved yet, a draft with its checks, and what it says when it can't tell.

const check = (code: string, result: string, message: string) => ({ code, result, message }) as never;
const passed = check("title", "passed", "The page has a title.");
const advice = check("picture_description", "advice", "These pictures have no description.");
const unchecked = check("contrast", "unchecked", "YouGrow can't tell whether the text is easy to read.");
const stops = check("own_form", "stops", "The page asks for people's details itself.");
const draft = (checks: never[]): BuiltCard["draft"] => ({ id: "bp_a", files: 14, bytes: 1_100_000, savedAt: "2026-06-01T10:00:00.000Z", editor: "Claude Code", checks });
const esc = (t: string) => t.replace(/'/g, "&#x27;");
const html = (card: BuiltCard, help: string | null = "/help/build-in-your-editor#save") => renderToStaticMarkup(createElement(BuiltPageCard, { one: "idea", name: "Rare plant box", card, help }));

describe("BuiltPageCard", () => {
  it("gives the line to ask the editor with while nothing is saved", () => {
    const out = html({ draft: null, problem: null, hosting: null });
    expect(out).toContain(W.none);
    expect(out).toContain("Save the page for my YouGrow idea “Rare plant box” to YouGrow");
    expect(out).toContain(esc("Build this idea's page in your own editor"));
    expect(out).toContain('href="/help/build-in-your-editor#save"');
    expect(out).not.toContain(`>${W.draft}<`);
    expect(html({ draft: null, problem: null, hosting: null }, null)).not.toContain("/help/");
  });

  it("says where the draft came from, its size and how the checks came out, with what passed behind See all", () => {
    const out = html({ draft: draft([advice, unchecked, passed] as never[]), problem: null, hosting: null });
    expect(out).toContain("Saved from Claude Code · 14 files · 1.1 MB");
    expect(out).toContain(W.clear);
    expect(out).toContain(esc("1 passed, 1 to look at, 1 we couldn't check."));
    for (const shown of [">Advice<", ">Not checked<", ">See all<"]) expect(out).toContain(shown);
    expect(out).not.toContain("The page has a title.");
    expect(out).not.toContain(W.stops);
    expect(out).not.toContain(W.askLabel);
  });

  it("says what stops it, and gives the line to have the editor fix it", () => {
    const out = html({ draft: draft([stops, passed] as never[]), problem: null, hosting: null });
    expect(out).toContain(W.stops);
    expect(out).toContain(">Stops Publish<");
    expect(out).toContain("1 to fix, 1 passed.");
    expect(out).toContain("Check the page for my YouGrow idea “Rare plant box”, fix what stops it, then save it again");
  });

  it("never says nothing is saved when it couldn't read the draft, and says when checks may be old", () => {
    const unread = html({ draft: null, problem: W.unreadable, hosting: null });
    expect(unread).toContain(esc(W.unreadable));
    expect(unread).not.toContain(W.none);
    expect(unread).not.toContain(W.askLabel);
    expect(html({ draft: draft([passed] as never[]), problem: CHECKS_OLD_WORDS.files_gone, hosting: null })).toContain(esc(CHECKS_OLD_WORDS.files_gone));
  });

  it("has no Publish or Preview button yet", () => {
    expect(html({ draft: draft([passed] as never[]), problem: null, hosting: null })).not.toMatch(/<button[^>]*>(Publish|Preview)/);
  });

  it("counts nothing as nothing", () => {
    expect(checksCount([])).toBe("");
  });
});
