import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PAGE_FILE_TYPES } from "./unpack";
import * as words from "./words";
import { LIMITS_LINE, sizeWords, UNPACK_WORDS, UPLOAD_WORDS } from "./words";

/** Every string these words hold, with where it sits. */
function all(prefix: string, v: unknown): Array<[string, string]> {
  if (typeof v === "string") return [[prefix, v]];
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => all(`${prefix} ${k}`, x));
  return [];
}

describe("the words of pages built in an editor", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    const found = all("words", { ...words });
    expect(found.length).toBeGreaterThan(30);
    for (const [where, text] of found) {
      expect(dashesIn(text), where).toEqual([]);
      expect(aiTellsIn(text), where).toEqual([]);
    }
  });

  it("say what happened and what to do, in a few short sentences", () => {
    for (const [where, text] of [...all("unpack", UNPACK_WORDS), ...all("upload", UPLOAD_WORDS)]) {
      expect(text.length, where).toBeLessThanOrEqual(230);
      expect(text, where).toMatch(/\.$/);
    }
  });

  it("name the real limits", () => {
    expect(LIMITS_LINE).toBe("At most 200 files and 10 MB a page, 5 MB a file, unpacked. Web files only: pages, styles, scripts, pictures and fonts.");
    expect(Object.keys(PAGE_FILE_TYPES)).toContain("woff2");
  });

  it("say sizes as people do", () => {
    expect([200, 940_000, 1_000_000, 1_140_000, 10_000_000].map(sizeWords)).toEqual(["1 KB", "940 KB", "1 MB", "1.1 MB", "10 MB"]);
  });
});
