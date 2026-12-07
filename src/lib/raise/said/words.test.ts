import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** Every string in words.ts, with each function called on sample values. */
function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") stringsIn((value as (...a: unknown[]) => unknown)(3, "sample"), out);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

describe("What investors said's words", () => {
  it("are in house style: no dashes as punctuation and none of the AI tells", () => {
    const all = stringsIn(words);
    expect(all.length).toBeGreaterThan(60);
    for (const s of all) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });

  it("say every error the routes answer with in words", () => {
    for (const e of ["setup_needed", "no_email", "no_linkedin", "not_included", "rate_limited", "deck_not_found", "version_not_kept", "sent_full", "deck_limit", "not_found", "stale"]) {
      expect(words.saidMessage(e)).not.toBe(words.saidMessage(undefined));
    }
  });
});
