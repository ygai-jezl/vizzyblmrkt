import { describe, expect, it } from "vitest";
import { docToMarkdown } from "@/lib/developers/markdown";
import { HELP_BODIES } from "@/components/help/bodies";
import { addFieldWarning, MATCH_WORDS } from "@/lib/audience/fieldMatch";
import { LINKEDIN_WORDS } from "@/lib/audience/linkedin";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { createNewWords, existingFieldWords, KEEP_NO_CONTACT, PASTE_KEEP_WORDS, PASTE_MESSAGES } from "@/lib/crm/paste/words";

/** The help pages with Paste keeps everything on (PASTE_KEEP_ALL_ENABLED) say what the screens say. */

const md = (slug: string, pasteKeepAll: boolean) =>
  docToMarkdown(HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson: true, vizzyPaste: false, pasteKeepAll }), "https://app.example.com");

describe("help with every pasted column kept", () => {
  it("paste-a-list explains where each column goes, LinkedIn people and the look-alike check", () => {
    const on = md("paste-a-list", true);
    for (const w of [
      "Every column kept",
      PASTE_KEEP_WORDS.whereTitle,
      PASTE_KEEP_WORDS.yourField,
      existingFieldWords("HQ city"),
      createNewWords("Headquarters"),
      LINKEDIN_WORDS.only,
      LINKEDIN_WORDS.onlyNote,
      KEEP_NO_CONTACT,
      PASTE_MESSAGES.fields_full,
      PASTE_MESSAGES.options_full,
    ]) {
      expect(on).toContain(w);
    }
    expect(on).not.toContain("the LinkedIn columns are never kept");
    const off = md("paste-a-list", false);
    expect(off).not.toContain("Every column kept");
    expect(off).toContain("the LinkedIn columns are never kept");
  });

  it("your-audience says Add field checks for a look-alike first", () => {
    const on = md("your-audience", true);
    expect(on).toContain(addFieldWarning({ label: "HQ city", object: "company" }));
    expect(on).toContain(MATCH_WORDS.lookalikesTitle);
    expect(md("your-audience", false)).not.toContain(MATCH_WORDS.lookalikesTitle);
  });

  it("is in house style", () => {
    for (const slug of ["paste-a-list", "your-audience"]) {
      const text = md(slug, true);
      expect(dashesIn(text)).toEqual([]);
      expect(aiTellsIn(text)).toEqual([]);
    }
  });
});
