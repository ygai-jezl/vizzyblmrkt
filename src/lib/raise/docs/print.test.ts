import { describe, expect, it } from "vitest";
import { DECK_PRINT_CSS, PRINT_ROOT_ID, PRINT_SLIDE_CLASS, pdfFileName } from "./print";

describe("the print stylesheet for Save as PDF", () => {
  it("makes each page one 16:9 slide, 13.333 by 7.5 inches, with no margin", () => {
    expect(DECK_PRINT_CSS).toContain("@page { size: 13.333in 7.5in; margin: 0; }");
    expect(DECK_PRINT_CSS).toContain(`.${PRINT_SLIDE_CLASS} { width: 13.333in; height: 7.5in; overflow: hidden;`);
  });

  it("breaks after every slide but the last, and keeps the colours exact", () => {
    expect(DECK_PRINT_CSS).toContain("break-after: page; page-break-after: always;");
    expect(DECK_PRINT_CSS).toContain(`.${PRINT_SLIDE_CLASS}:last-child { break-after: auto;`);
    expect(DECK_PRINT_CSS).toContain("-webkit-print-color-adjust: exact; print-color-adjust: exact;");
  });

  it("prints only the print root, and never shows it on screen", () => {
    expect(PRINT_ROOT_ID).toBe("raise-print-root");
    expect(DECK_PRINT_CSS).toContain("body > :not(#raise-print-root) { display: none !important; }");
    expect(DECK_PRINT_CSS).toContain("#raise-print-root { display: block; }");
    expect(DECK_PRINT_CSS).toContain("@media screen { #raise-print-root { display: none; } }");
  });

  it("never lets the page's own height or overflow cut pages off", () => {
    expect(DECK_PRINT_CSS).toContain("height: auto !important; overflow: visible !important;");
  });
});

describe("the PDF's file name", () => {
  it("puts the brand first, then the kind of deck and its version, and YouGrow last", () => {
    expect(pdfFileName({ brandName: "Acme", title: "Acme", audience: "investor", version: 1 })).toBe("Acme Investor deck v1 YouGrow");
    expect(pdfFileName({ brandName: "Fernhill Plants", title: "Spring stock loan", audience: "lender", version: 2 })).toBe("Fernhill Plants Lender pack v2 YouGrow");
  });

  it("uses the deck's title without a brand name, leaves out the version before a save, and drops marks no file allows", () => {
    expect(pdfFileName({ brandName: "  ", title: "Seed round", audience: "investor", version: null })).toBe("Seed round Investor deck YouGrow");
    expect(pdfFileName({ brandName: 'Acme: "Tools" / Co', title: "x", audience: "investor", version: 3 })).toBe("Acme Tools Co Investor deck v3 YouGrow");
  });
});
