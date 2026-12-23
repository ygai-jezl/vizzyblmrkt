import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MAX_TAG_ADDRESSES, TAG_DROP_REASONS, TAG_RESULTS } from "@/lib/types/pageTag";
import { canvasLine, SITE_CANVAS_WORDS, EDITOR_APPS, EDITOR_DOOR_WORDS, editorDoorLine, editorDoorPath, editorKeyName, editorLine, isEditorApp, MORE_EDITORS_WORDS, PAGE_ADDRESS_ERRORS, PAGE_ADDRESS_WORDS, PAGE_CARD_WORDS, PAGE_REFUSALS, PAGE_STATUS_WORDS, PANEL_WORDS, SITE_PAGE_ERRORS, SITE_PAGE_WORDS, SOURCE_WORDS, sitePageLine, TEST_CONFIRMED_WORDS, YOUR_PAGES_ERRORS, YOUR_PAGES_WORDS, pageSnippet, panelWords } from "./words";

// Every word a page or the brand reads keeps to the house writing rules.

function allWords(): Array<[string, string]> {
  return [...Object.entries(PAGE_REFUSALS).map(([k, v]): [string, string] => [`refusal ${k}`, v]), ...Object.entries(PANEL_WORDS).map(([k, v]): [string, string] => [`panel ${k}`, v]), ...Object.entries(TEST_CONFIRMED_WORDS).map(([k, v]): [string, string] => [`test confirmed ${k}`, v]), ...Object.entries(PAGE_CARD_WORDS).map(([k, v]): [string, string] => [`page card ${k}`, v]), ...Object.entries(SOURCE_WORDS).map(([k, v]): [string, string] => [`source ${k}`, v]), ...Object.entries(YOUR_PAGES_WORDS).map(([k, v]): [string, string] => [`your pages ${k}`, v]), ...Object.entries(YOUR_PAGES_ERRORS).map(([k, v]): [string, string] => [`your pages error ${k}`, v]), ...Object.entries(SITE_PAGE_WORDS).map(([k, v]): [string, string] => [`site page ${k}`, v]), ...Object.entries(SITE_PAGE_ERRORS).map(([k, v]): [string, string] => [`site page error ${k}`, v]), ...Object.entries(PAGE_STATUS_WORDS).flatMap(([k, v]): Array<[string, string]> => [[`status ${k} label`, v.label], [`status ${k}`, v.text]]), ...Object.entries(EDITOR_DOOR_WORDS).flatMap(([k, v]): Array<[string, string]> => (typeof v === "string" ? [[`editor door ${k}`, v]] : v.map((x, i): [string, string] => [`editor door ${k} ${i}`, x]))), ...Object.entries(MORE_EDITORS_WORDS).flatMap(([k, v]): Array<[string, string]> => (typeof v === "string" ? [[`more editors ${k}`, v]] : Object.entries(v).map(([e, x]): [string, string] => [`more editors ${k} ${e}`, x])))];
}

/** Every string in a nested words object, with where it sits. */
function nested(prefix: string, words: object): Array<[string, string]> {
  return Object.entries(words).flatMap(([k, v]): Array<[string, string]> => (typeof v === "string" ? [[`${prefix} ${k}`, v]] : nested(`${prefix} ${k}`, v as object)));
}

describe("Page addresses' words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    for (const [where, text] of [...nested("page address", PAGE_ADDRESS_WORDS), ...nested("page address error", PAGE_ADDRESS_ERRORS)]) {
      expect(dashesIn(text), where).toEqual([]);
      expect(aiTellsIn(text), where).toEqual([]);
    }
  });

  it("say what every check found and why every address stopped", () => {
    for (const r of TAG_RESULTS) expect(PAGE_ADDRESS_WORDS.results[r], r).toMatch(/\.$/);
    for (const r of TAG_DROP_REASONS) expect(PAGE_ADDRESS_WORDS.dropped[r], r).toMatch(/\.$/);
  });

  it("name the real limit on addresses", () => {
    expect(PAGE_ADDRESS_ERRORS.too_many).toContain(String(MAX_TAG_ADDRESSES));
  });
});

describe("the waitlist on any page's words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    for (const [where, text] of allWords()) {
      expect(dashesIn(text), where).toEqual([]);
      expect(aiTellsIn(text), where).toEqual([]);
    }
  });

  it("say what happened and what to do, in a sentence or two", () => {
    for (const [where, text] of Object.entries(PAGE_REFUSALS)) {
      expect(text.length, where).toBeLessThanOrEqual(200);
      expect(text.endsWith("."), where).toBe(true);
    }
  });
});

describe("the page canvas's words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    const words = Object.entries(SITE_CANVAS_WORDS).flatMap(([k, v]): Array<[string, string]> =>
      typeof v === "function" ? [[`canvas ${k} 1`, v(1)], [`canvas ${k} 3`, v(3)]] : [[`canvas ${k}`, v]],
    );
    for (const [where, text] of words) {
      expect(dashesIn(text), where).toEqual([]);
      expect(aiTellsIn(text), where).toEqual([]);
    }
  });

  it("fill in the idea, the block and the zoom", () => {
    expect(canvasLine(SITE_CANVAS_WORDS.title, { idea: "Rare plant box" })).toBe("Rare plant box · page");
    expect(canvasLine(SITE_CANVAS_WORDS.selected, { block: "Hero" })).toBe("Hero selected · ask Vizzy about it");
    expect(canvasLine(SITE_CANVAS_WORDS.zoomAt, { n: 75 })).toBe("75%");
    expect(canvasLine(SITE_CANVAS_WORDS.title, { idea: "Box $& co" })).toBe("Box $& co · page");
    expect(canvasLine(SITE_CANVAS_WORDS.looksTitle, { idea: "Rare plant box" })).toBe("Rare plant box · looks");
    expect(SITE_CANVAS_WORDS.checks(1)).toBe("1 check to read");
    expect(SITE_CANVAS_WORDS.checks(2)).toBe("2 checks to read");
  });
});

describe("sitePageLine", () => {
  it("fills in the version, the idea word and the address, and keeps $ in a name as typed", () => {
    expect(sitePageLine(SITE_PAGE_WORDS.publishTitle, { n: 3 })).toBe("Publish version 3?");
    expect(sitePageLine(SITE_PAGE_WORDS.publishTesting, { one: "idea" })).toBe("This idea is Exploring. Publishing moves it to Testing.");
    expect(sitePageLine("at {address}", { address: "https://a.test/$&" })).toBe("at https://a.test/$&");
    expect(sitePageLine("{n} and {one}", {})).toBe("{n} and {one}");
  });
});

describe("panelWords and pageSnippet", () => {
  it("fill in the idea word and where domains are verified", () => {
    expect(panelWords(PANEL_WORDS.noDomains, { place: "Settings › Sending" })).toBe("No verified domains yet, so real sign-ups can't come in. Add and verify a domain in Settings › Sending.");
    expect(panelWords("this {one}'s list", { one: "idea" })).toBe("this idea's list");
    expect(panelWords("keeps {other}")).toBe("keeps {other}");
  });

  it("give the script once and the form with its key", () => {
    expect(pageSnippet("https://app.yougrow.test/sites.js", "ygp_ABC")).toBe('<script src="https://app.yougrow.test/sites.js" defer></script>\n<yg-waitlist key="ygp_ABC"></yg-waitlist>');
  });
});

describe("the Build in Antigravity sheet", () => {
  it("names the key for the editor and the launch, in at most 60 characters", () => {
    expect(editorKeyName("Spring  list")).toBe("Antigravity: Spring list");
    const long = editorKeyName("A very long launch name that goes on and on past the limit");
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("…")).toBe(true);
  });

  it("names the key for each editor in Build in your editor (website builder 8)", () => {
    expect(EDITOR_APPS.map((e) => editorKeyName("Rare plant box", e))).toEqual(["Antigravity: Rare plant box", "Claude Code: Rare plant box", "Grok Build (Cursor): Rare plant box", "VS Code: Rare plant box"]);
    for (const e of EDITOR_APPS) expect(editorKeyName("A very long launch name that goes on and on past the limit", e).length).toBeLessThanOrEqual(60);
    expect(editorLine(MORE_EDITORS_WORDS.setupTitle, "cursor")).toBe("Set up Grok Build (Cursor)");
    expect(editorLine(MORE_EDITORS_WORDS.keyRecord, "claude_code")).toBe("each Claude Code chat shows on Work's Today and on its task, with no transcript");
    expect(editorDoorPath("spring box", "vscode")).toBe("/admin/launches/spring%20box/widget?build=vscode");
    // With a key on How it connects (website builder 9), where a fresh sign in to make one comes back.
    expect(editorDoorPath("spring box", "vscode", "key")).toBe("/admin/launches/spring%20box/widget?build=vscode&how=key");
    expect(EDITOR_APPS.every(isEditorApp)).toBe(true);
    for (const other of ["script", "base44", "mcp_other", "", null, ["vscode"]]) expect(isEditorApp(other), String(other)).toBe(false);
  });

  it("fills the idea word, the brand and the name as typed, even with $ signs in them", () => {
    expect(editorDoorLine(EDITOR_DOOR_WORDS.prompt, { one: "idea", brand: "Fernhill Plants", name: "Spring seed box" })).toBe("Build the page for my YouGrow idea “Spring seed box”");
    expect(editorDoorLine(EDITOR_DOOR_WORDS.prompt, { one: "launch", brand: "B", name: "Save $& and $' now" })).toBe("Build the page for my YouGrow launch “Save $& and $' now”");
    expect(editorDoorLine(EDITOR_DOOR_WORDS.keyText, { one: "idea", brand: "A $1 shop", name: "x" })).toContain("Make a key for A $1 shop.");
  });
});
