import { describe, it, expect, afterEach } from "vitest";
import { join } from "node:path";
import { appendFileSync, writeFileSync } from "node:fs";
import { chatTitle, TITLE_LINE_MAX } from "../src/workHook/title.js";
import { SESSION_ID } from "./scan-vectors";
import { tempHome, type TempHome } from "./workHook.helpers";

/**
 * The chat's name, read from the end of Claude Code's transcript file: Claude Code's own name (an
 * ai-title line) or the person's from /rename (a custom-title line), the newest within 8 MB of
 * the end, and only from whole lines of this chat.
 */

const OTHER = "7f3c2a10-5b9d-4e1f-8c6a-000000000002";

let home: TempHome | null = null;
afterEach(() => {
  home?.done();
  home = null;
});

const ai = (aiTitle: string, sessionId = SESSION_ID) => JSON.stringify({ type: "ai-title", aiTitle, sessionId });
const custom = (customTitle: string, sessionId = SESSION_ID) => JSON.stringify({ type: "custom-title", customTitle, sessionId });
const said = (text: string) => JSON.stringify({ type: "user", sessionId: SESSION_ID, message: { role: "user", content: text } });

let files = 0;

/** A transcript file in this test's throwaway home, from whole lines. */
function transcript(lines: string[], o: { partial?: string } = {}): string {
  home ??= tempHome();
  files += 1;
  const file = join(home.home, `t${files}.jsonl`);
  writeFileSync(file, lines.map((l) => `${l}\n`).join("") + (o.partial ?? ""));
  return file;
}

describe("the chat's name", () => {
  it("is the newest ai-title of this chat", () => {
    const file = transcript([said("Set the order cut-off"), ai("Order cut-off time"), said("And the email"), ai("Order cut-off time and email")]);
    expect(chatTitle(file, SESSION_ID)).toEqual({ text: "Order cut-off time and email", from: "ai" });
  });

  it("is the person's own name from /rename over any ai-title, newer or older", () => {
    const file = transcript([ai("Order cut-off time"), custom("Cut-off for the bakery"), said("go on"), ai("Order cut-off time and email")]);
    expect(chatTitle(file, SESSION_ID)).toEqual({ text: "Cut-off for the bakery", from: "custom" });
    const renamed = transcript([custom("First name"), ai("Order cut-off time"), custom("Second name")]);
    expect(chatTitle(renamed, SESSION_ID)).toEqual({ text: "Second name", from: "custom" });
  });

  it("leaves out another chat's lines, and lines that only mention a name", () => {
    const file = transcript([ai("Mine"), ai("Another chat", OTHER), custom("Another rename", OTHER), said(`I wrote ${ai("Not a name")} in a message`)]);
    expect(chatTitle(file, SESSION_ID)).toEqual({ text: "Mine", from: "ai" });
    expect(chatTitle(file, OTHER)).toEqual({ text: "Another rename", from: "custom" });
  });

  it("skips a last line Claude Code is still writing", () => {
    const file = transcript([ai("Order cut-off time")], { partial: custom("Half writ").slice(0, -3) });
    expect(chatTitle(file, SESSION_ID)).toEqual({ text: "Order cut-off time", from: "ai" });
    appendFileSync(file, `${custom("Half writ").slice(-3)}\n`);
    expect(chatTitle(file, SESSION_ID)).toEqual({ text: "Half writ", from: "custom" });
  });

  it("reads lines that cross a step, and the file's first line", () => {
    const file = transcript([custom("From the first line"), said("x".repeat(5_000)), ai("Newest")]);
    expect(chatTitle(file, SESSION_ID, { step: 7 })).toEqual({ text: "From the first line", from: "custom" });
    expect(chatTitle(file, SESSION_ID, { step: 1 })).toEqual({ text: "From the first line", from: "custom" });
  });

  it("is null with no name within 8 MB of the end, no file, or an empty or blank name", () => {
    const filler = said("y".repeat(1_000_000));
    const file = transcript([ai("Too far back"), ...Array.from({ length: 9 }, () => filler)]);
    expect(chatTitle(file, SESSION_ID)).toBeNull();
    // Within the window, the same line is found.
    expect(chatTitle(file, SESSION_ID, { span: 20 * 1024 * 1024 })).toEqual({ text: "Too far back", from: "ai" });
    expect(chatTitle(join(home!.home, "missing.jsonl"), SESSION_ID)).toBeNull();
    expect(chatTitle(null, SESSION_ID)).toBeNull();
    expect(chatTitle(transcript([]), SESSION_ID)).toBeNull();
    expect(chatTitle(transcript([ai("   "), JSON.stringify({ type: "ai-title", sessionId: SESSION_ID })]), SESSION_ID)).toBeNull();
  });

  it("never parses a long line, even one that holds a name's words", () => {
    const long = JSON.stringify({ type: "ai-title", aiTitle: "z".repeat(TITLE_LINE_MAX), sessionId: SESSION_ID });
    expect(chatTitle(transcript([ai("Short one"), long]), SESSION_ID)).toEqual({ text: "Short one", from: "ai" });
  });
});
