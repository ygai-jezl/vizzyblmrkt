import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WholePersonFirm } from "@/lib/audience/wholePerson";
import { FirmPeople } from "./FirmPeople";
import { FieldsPanel } from "./FieldsPanel";

// The firm on a person's page (PERSON_FIRM_PANEL_ENABLED), with made-up people.
const firm = (over: Partial<WholePersonFirm> = {}): WholePersonFirm => ({
  id: "co_0000000000000000000000000000000000000001",
  name: "Meadow Seed Fund",
  domain: "meadowseed.test",
  values: {},
  others: [],
  more: 0,
  ...over,
});
const draw = (f: WholePersonFirm) => renderToStaticMarkup(createElement(FirmPeople, { firm: f }));

describe("FirmPeople", () => {
  it("names the others there, each linking to their page, then how many more", () => {
    const html = draw(firm({ others: [{ id: "ct_sam", name: "Sam Sample" }, { id: "ct_lee", name: "Lee Example" }], more: 3 }));
    expect(html).toContain("Also at this firm:");
    expect(html).toContain('href="/admin/crm/people/ct_sam"');
    expect(html).toContain("Sam Sample");
    expect(html).toContain("Lee Example");
    expect(html).toContain("and 3 more");
  });

  it("says only how many when no one else there has a name, and always links to the firm", () => {
    const html = draw(firm({ more: 2 }));
    expect(html).toContain("2 other people at this firm");
    expect(html).not.toContain("Also at this firm");
    expect(html).toContain('href="/admin/crm?tab=companies&amp;company=co_0000000000000000000000000000000000000001"');
    expect(html).toContain("Open the firm");
    const alone = draw(firm());
    expect(alone).not.toContain("at this firm");
    expect(alone).toContain("Open the firm");
  });
});

describe("FieldsPanel with a footer", () => {
  it("draws the footer inside the panel, under the firm's title", () => {
    const html = renderToStaticMarkup(
      createElement(FieldsPanel, { object: "company", recordId: "co_1", initialValues: {}, canEdit: false, title: "Firm · Meadow Seed Fund", footer: createElement("p", null, "Footer line") }),
    );
    expect(html).toContain("Firm · Meadow Seed Fund");
    expect(html).toContain("Footer line");
  });
});
