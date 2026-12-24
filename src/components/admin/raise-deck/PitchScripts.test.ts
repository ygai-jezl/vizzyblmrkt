import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { scriptView, type ScriptView } from "@/lib/raise/docs/scriptView";
import { NOW, block, slide } from "@/lib/raise/docs/testing/fixtures";
import type { PitchScript } from "@/lib/raise/docs/types";
import { PRESENT_WORDS, SCRIPT_WORDS, STUDIO_WORDS } from "@/lib/raise/docs/words";
import { scriptMessageFor } from "./api";
import { ScriptsCard, type ScriptsCardProps } from "./PitchScripts";
import { RehearseScreen } from "./ScriptRehearse";
import { TabBody } from "./SideTabs";

/** Pitch scripts (RAISE_SCRIPTS_ENABLED): the card on the Talk track tab, the open script, and Rehearse. */

const decode = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const words = (html: string) => decode(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const people = block({ id: "mb_people01", meaning: "waitlistPeople", display: "1,240", value: 1240, noun: "people", name: "People on your list" });
const slides = [slide({ id: "sl_problem1", section: "problem" }), slide({ id: "sl_traction", section: "traction", blocks: [people] }), slide({ id: "sl_ask00001", section: "ask" })];

const stored: PitchScript = {
  minutes: 1,
  fromVersion: 4,
  parts: [
    { key: "hook", text: "Small shops lose a whole Sunday to counting stock.", slideIds: ["sl_problem1"] },
    { key: "proof", text: "{{mb_people01}} people joined in 10 weeks.", slideIds: ["sl_traction"] },
    { key: "ask", text: "We are raising $500,000 to reach 1,000 shops.", slideIds: ["sl_ask00001"] },
  ],
  blocks: [people],
  words: 140,
  at: NOW.toISOString(),
  by: "vizzy",
};
const one = (version = 4): ScriptView => scriptView(stored, { version, audience: "investor", slides }, "Vizzy");

const card = (over: Partial<ScriptsCardProps> = {}) =>
  renderToStaticMarkup(
    createElement(ScriptsCard, {
      scripts: [one()],
      version: 4,
      canWrite: true,
      isAdmin: true,
      dirty: false,
      language: "en",
      dir: "ltr",
      now: NOW,
      open: null,
      busy: null,
      message: null,
      copied: false,
      onOpen: vi.fn(),
      onWrite: vi.fn(),
      onCopy: vi.fn(),
      onRehearse: vi.fn(),
      ...over,
    }),
  );

describe("the Pitch scripts card", () => {
  it("has a row for each length: a written one to open and rehearse, the other to write", () => {
    const out = words(card());
    expect(out).toContain(SCRIPT_WORDS.card);
    expect(out).toContain(`1 minute ${SCRIPT_WORDS.rowLine(140, 4)}`);
    expect(out).toContain(`3 minutes ${SCRIPT_WORDS.notWritten}`);
    expect(out).toContain(SCRIPT_WORDS.open);
    expect(out).toContain(SCRIPT_WORDS.writeIt);
  });

  it("tells an admin whose plan lacks the Raise kit that, not that only admins can write", () => {
    const out = words(card({ canWrite: false, isAdmin: true }));
    expect(out).not.toContain(SCRIPT_WORDS.writeIt);
    expect(out).toContain(SCRIPT_WORDS.errors.not_included);
    expect(out).not.toContain(SCRIPT_WORDS.onlyAdmins);
  });

  it("shows a member no Write, and says why", () => {
    const out = words(card({ canWrite: false, isAdmin: false }));
    expect(out).not.toContain(SCRIPT_WORDS.writeIt);
    expect(out).toContain(SCRIPT_WORDS.onlyAdmins);
    expect(words(card({ canWrite: false, isAdmin: false, open: 1 }))).not.toContain(SCRIPT_WORDS.writeAgain);
  });

  it("asks for a save first while the deck has changes", () => {
    const html = card({ dirty: true });
    expect(words(html)).toContain(SCRIPT_WORDS.saveFirst);
    expect(html).toMatch(/disabled=""[^>]*>Write it/);
  });

  it("says it is writing, and what went wrong in plain words", () => {
    expect(words(card({ busy: 3 }))).toContain(SCRIPT_WORDS.writing(3));
    expect(words(card({ message: scriptMessageFor("not_written") }))).toContain("I couldn't write it just now. Try again in a minute.");
  });
});

describe("an open script", () => {
  it("shows each part with its label, its numbers as chips and the slides it came from", () => {
    const html = card({ open: 1 });
    const out = words(html);
    expect(out).toContain(SCRIPT_WORDS.title(1));
    expect(out).toContain("Hook");
    expect(out).toContain("Proof");
    expect(out).toContain("The ask");
    expect(out).toContain("From slide 2 · Traction");
    expect(html).toMatch(/<button[^>]*>1,240<\/button>/);
    expect(out).toContain(SCRIPT_WORDS.noChecks);
    expect(out).toContain("Written by Vizzy, 26 Nov");
    expect(out).toContain(SCRIPT_WORDS.copy);
    expect(out).toContain(SCRIPT_WORDS.writeAgain);
    expect(out).not.toContain(SCRIPT_WORDS.stale(4, 4));
  });

  it("says when the deck has moved on since it was written", () => {
    expect(words(card({ scripts: [one(6)], version: 6, open: 1 }))).toContain("Written from version 4. The deck is now at version 6.");
  });

  it("reads in the deck's language and direction", () => {
    expect(card({ open: 1, language: "ar", dir: "rtl" })).toContain('lang="ar" dir="rtl"');
    expect(card({ open: 1 })).not.toContain('lang="en"');
  });
});

describe("the Talk track tab", () => {
  it("shows the card under the talk track when it is given one, and nothing new without it", () => {
    const props = { slide: slides[0]!, audience: "investor" as const, checks: [], sources: [], talk: { slide: { words: 9, seconds: 4 }, deck: { words: 300, seconds: 120 } }, now: NOW };
    const without = words(renderToStaticMarkup(createElement(TabBody, { tab: "talk", ...props })));
    expect(without).toContain(STUDIO_WORDS.talkLine);
    expect(without).not.toContain(SCRIPT_WORDS.card);
    const withCard = words(renderToStaticMarkup(createElement(TabBody, { tab: "talk", ...props, scripts: card() })));
    expect(withCard).toContain(SCRIPT_WORDS.card);
  });
});

describe("Rehearse a script", () => {
  const screen = (index: number, elapsed = { part: 12, total: 41 }) =>
    renderToStaticMarkup(
      createElement(RehearseScreen, { script: one(), kindLabel: "Investor deck, seed", language: "en", dir: "ltr", index, hint: false, elapsed, onGo: vi.fn(), onRestart: vi.fn(), onClose: vi.fn() }),
    );

  it("shows one part at a time, with its numbers filled in, and the timer for the part and the whole", () => {
    const out = words(screen(1));
    expect(out).toContain("1 minute pitch · Investor deck, seed");
    expect(out).toContain("Proof");
    expect(out).toContain("1,240 people joined in 10 weeks.");
    expect(out).not.toContain("Small shops lose");
    expect(out).toContain(SCRIPT_WORDS.rehearseWords.partOf(2, 3));
    expect(out).toMatch(/This part 0:12 of about 0:0\d/);
    expect(out).toMatch(/Total 0:41 of about 0:\d\d/);
    expect(out).toContain(PRESENT_WORDS.restart);
  });

  it("fills the whole screen: the spaced list it opens from adds no gap above it", () => {
    expect(screen(0)).toMatch(/^<div role="dialog"[^>]*class="[^"]*\bfixed inset-0\b[^"]*!mt-0/);
  });

  it("turns the part's timer amber when it runs over, and keeps Back and Next inside the script", () => {
    expect(screen(0, { part: 60, total: 60 })).toContain('data-over="true"');
    expect(screen(0, { part: 0, total: 0 })).not.toContain('data-over="true"');
    expect(screen(0)).toMatch(/disabled=""[^>]*>Back/);
    expect(screen(2)).toMatch(/disabled=""[^>]*>Next/);
  });
});
