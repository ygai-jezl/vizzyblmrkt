import { describe, expect, it } from "vitest";
import { docToMarkdown } from "@/lib/developers/markdown";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import RaiseKitHelp from "@/components/help/pages/raise-kit";
import * as words from "./words";

/** Every string in words.ts, with each function called on sample values. */
/** Every currency a deck can offer, for the words that list them. */
const CODES = ["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"];

function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") {
    const f = value as (...a: unknown[]) => unknown;
    // A note's parts, a list of tools, a list of languages and a script part's slides are lists; every other function takes numbers or words.
    stringsIn(
      f === words.NOTE_WORDS.refreshed
        ? f(["slide 4 sign-ups 4,310 to 4,402"])
        : f === words.orList || f === words.andList || f === words.CHECK_WORDS.two_tools || f === words.CHAT_WORDS.languagesOffered
          ? f(["Google Analytics", "Cloudflare", "Stripe"])
          : f === words.SCRIPT_WORDS.fromSlides
            ? f(["3 · Traction", "5 · The ask"])
          : f === words.OP_ISSUES.currencyNeededOf
            ? f(CODES)
            : f === words.OP_ISSUES.currencyNotOffered
              ? f("CAD", CODES)
              : f === words.MONEY_WORDS.otherCurrencyOf
                ? f("Acme Pay", "MRR", "JPY", CODES)
                : f(3, "sample"),
      out,
    );
  }
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

describe("the Raise kit's words", () => {
  it("are in house style: no dashes as punctuation and none of the AI tells", () => {
    const all = stringsIn(words);
    expect(all.length).toBeGreaterThan(100);
    for (const s of all) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });

  it("keep the UK reminder exactly as the plan wrote it", () => {
    expect(words.UK_PROMOTION_REMINDER).toBe(
      "Sending this deck to invite investment is a financial promotion in the UK. Send it only to people an exemption covers. Ask your lawyer which one applies.",
    );
  });

  it("are quoted by the help page: the UK reminder, the check messages and the list's messages", () => {
    const md = docToMarkdown(RaiseKitHelp(), "https://app.example.com");
    expect(md).toContain(words.UK_PROMOTION_REMINDER);
    for (const m of [words.CHECK_WORDS.headline_label, words.CHECK_WORDS.missing_ask, words.RAISE_MESSAGES.notIncluded, words.RAISE_MESSAGES.stale]) expect(md).toContain(m);
    for (const line of md.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
