import { describe, expect, it } from "vitest";
import { namesFirm } from "./firmWords";

describe("whether a message names a firm", () => {
  it.each([
    ["Teal Ventures", "Hi Jo, Teal Ventures backs clinics."],
    ["Teal Ventures LLP", "Hi Jo, Teal Ventures backs clinics."],
    ["tealventures", "Hi Jo, Teal Ventures backs clinics."],
    ["Teal Ventures", "TEAL VENTURES' clinics"],
    ["The Larch Fund", "I saw Larch Fund's note."],
    ["Moss and Fern", "Moss & Fern"],
    ["Müller Ventures", "Mueller Ventures"],
    ["山田ファンド", "山田ファンドの皆様"],
  ])("%s is named", (firm, message) => {
    expect(namesFirm(message, firm)).toBe(true);
  });

  it.each([
    ["Teal Ventures", "188 clinics use Acme."],
    // A piece of a word, or one word of several.
    ["Fin", "Our finance team grew."],
    ["Teal Ventures", "We painted it teal."],
    ["山田ファンド", "Hi Jo"],
    ["", "Hi Jo"],
  ])("%s isn't", (firm, message) => {
    expect(namesFirm(message, firm)).toBe(false);
  });
});
