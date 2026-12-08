import { describe, expect, it } from "vitest";
import { docToMarkdown } from "@/lib/developers/markdown";
import { HELP_BODIES } from "@/components/help/bodies";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { firmFieldWords, peopleFieldWords, unnamedColumnWords, widerWords } from "@/lib/crm/paste/words";

/** Paste a list's help with Paste shows what goes where on (PASTE_COLUMN_CHECK_ENABLED) says what the card says. */

const md = (pasteColumnCheck: boolean, pasteKeepAll = true) =>
  docToMarkdown(HELP_BODIES["paste-a-list"]!({ people: true, fields: true, fieldFilters: true, addPerson: true, vizzyPaste: false, pasteKeepAll, pasteColumnCheck }), "https://app.example.com");

describe("help for checking what goes where", () => {
  it("explains the examples, the missing name, the People question and Fund HQ", () => {
    const on = md(true);
    for (const w of ["Check what goes where", widerWords(16, 15, [16]), unnamedColumnWords(16), firmFieldWords("Investments made"), peopleFieldWords("Total Number of Investments"), "Fund HQ"]) {
      expect(on).toContain(w);
    }
  });

  it("says nothing of it with the switch off, or without every column kept", () => {
    expect(md(false)).not.toContain("Check what goes where");
    expect(md(false)).not.toContain(widerWords(16, 15, [16]));
    expect(md(true, false)).not.toContain("Check what goes where");
    expect(md(true, false)).not.toContain(widerWords(16, 15, [16]));
  });

  it("is in the house style", () => {
    const on = md(true);
    const start = on.indexOf("Check what goes where");
    const section = on.slice(start, on.indexOf("\n## ", start + 1));
    expect(dashesIn(section)).toEqual([]);
    expect(aiTellsIn(section)).toEqual([]);
  });
});
