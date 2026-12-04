import { describe, expect, it } from "vitest";
import { docToMarkdown } from "@/lib/developers/markdown";
import { HELP_BODIES } from "@/components/help/bodies";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { COMPANY_VIZZY_NOTE } from "@/lib/crm/paste/words";

/** The help pages with Vizzy reading Companies fields (VIZZY_COMPANY_FIELDS_ENABLED) say what Vizzy reads. */

const md = (slug: string, vizzyCompanies: boolean) =>
  docToMarkdown(
    HELP_BODIES[slug]!({ people: true, fields: true, vizzyFields: true, vizzyTextFields: true, addPerson: true, vizzyPaste: false, pasteKeepAll: true, vizzyCompanies }),
    "https://app.example.com",
  );

describe("help with Vizzy reading Companies fields", () => {
  it("your-audience says Vizzy reads companies by the same rules, read only, and a firm's text field can be ticked", () => {
    const on = md("your-audience", true);
    expect(on).toContain("Vizzy reads your Companies fields by the same rules");
    expect(on).toContain("never who they are");
    expect(on).toContain("among the first 1,000 companies");
    expect(on).toContain("phone numbers and the names of the people linked to that firm taken out");
    expect(on).not.toContain("never sees who works at one");
    expect(on).toContain("a pasted list's new text field may start ticked");
    expect(on).toContain("or on Companies, such as a firm's thesis");
    const off = md("your-audience", false);
    expect(off).not.toContain("Companies fields by the same rules");
    expect(off).not.toContain("a firm's thesis");
  });

  it("paste-a-list says Yes for a firm's fields when on, and quotes the sheet's note when off", () => {
    const on = md("paste-a-list", true);
    expect(on).toContain("Vizzy reads a firm's fields by the same rules as a person's");
    expect(on).toContain("which you can change before Add");
    expect(on).toContain("Notes, Comments and other text start unticked");
    expect(on).not.toContain("a firm column made a text field starts ticked");
    expect(md("paste-a-list", false)).toContain(COMPANY_VIZZY_NOTE);
  });

  it("is in house style", () => {
    for (const slug of ["your-audience", "paste-a-list"]) {
      const text = md(slug, true);
      expect(dashesIn(text), slug).toEqual([]);
      expect(aiTellsIn(text), slug).toEqual([]);
    }
  });
});
