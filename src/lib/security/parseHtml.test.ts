import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";
import { parseHtml } from "./parseHtml";
import { TooSlowError, withinTime } from "./timeLimit";

/** Ordinary paragraphs, then comments that never close: reading stops well into the page. */
const ENDLESS = `<body>${"<p>ordinary words here</p>".repeat(3_000)}${"<!--".repeat(150_000)}</body>`;
const GOOD = `<body><main id="top" class="page"><h1>Tea by post</h1><p>We ship the same day.</p></main></body>`;
const stopped = () => expect(() => withinTime(() => parseHtml(ENDLESS), 60)).toThrow(TooSlowError);
const read = (root: ReturnType<typeof parseHtml>) => [root.querySelector("main")?.id, root.querySelector("h1")?.text, root.text];

describe("parseHtml", () => {
  it("reads a page as the parser does, with the options it is given", () => {
    expect(parseHtml(GOOD).toString()).toBe(parse(GOOD).toString());
    expect(parseHtml("<pre><b>x</b></pre>", { blockTextElements: { pre: true } }).toString()).toBe(parse("<pre><b>x</b></pre>", { blockTextElements: { pre: true } }).toString());
  });

  it("reads the next page from its start after one was stopped half way, every time", () => {
    const right = read(parseHtml(GOOD));
    expect(right).toEqual(["top", "Tea by post", "Tea by postWe ship the same day."]);
    for (let i = 0; i < 5; i += 1) {
      stopped();
      expect(read(parseHtml(GOOD))).toEqual(right);
    }
    // Two in a row, too: the second is stopped while it may still be putting things back.
    stopped();
    stopped();
    expect(read(parseHtml(GOOD))).toEqual(right);
  });

  it("does so wherever in a page it was stopped, inside a tag's attributes too", () => {
    // Most of the time goes on the attributes, so most stops land there.
    const attributes = `<div${" id=a class=b".repeat(50)}>x</div>`.repeat(5_000);
    for (let i = 0; i < 20; i += 1) {
      expect(() => withinTime(() => parseHtml(attributes), 3 + (i % 4))).toThrow(TooSlowError);
      // The first tag of the next page is the one that would lose them.
      expect(parseHtml(`<main id="top" class="page">Tea</main>`).querySelector("main")?.id).toBe("top");
    }
  });

  it("is the only way in: the parser used anywhere else would leave the next page wrong", () => {
    const uses: string[] = [];
    const look = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const at = join(dir, entry.name);
        if (entry.isDirectory()) look(at);
        else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && /import (?!type)[^;]*\bparse\b[^;]*from "node-html-parser"/.test(readFileSync(at, "utf8"))) uses.push(at);
      }
    };
    look("src");
    expect(uses).toEqual([join("src", "lib", "security", "parseHtml.ts")]);
  });
});
