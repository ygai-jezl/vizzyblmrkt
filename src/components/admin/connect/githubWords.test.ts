import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { CHOOSER_COPY, choiceLine, partialLine } from "./GitHubAccountChooser";

// The GitHub cards people read on Learn from repo and Settings › Connections keep the house
// style: no dashes as punctuation and no AI tells, in everything outside code comments.
const DIR = join(process.cwd(), "src", "components", "admin", "connect");

/** A file's text with its block, JSX and line comments taken out (a URL's // stays). */
function outsideComments(src: string): string {
  return src
    .replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "")
    .split("\n")
    .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");
}

describe("the GitHub cards' words", () => {
  it.each(["GitHubRepoChooser.tsx", "GitHubAccountChooser.tsx"])("%s has no dashes or AI tells outside comments", (file) => {
    const text = outsideComments(readFileSync(join(DIR, file), "utf8"));
    expect(dashesIn(text)).toEqual([]);
    expect(aiTellsIn(text)).toEqual([]);
  });

  it("the comment filter keeps the words and drops only comments", () => {
    const em = String.fromCharCode(0x2014);
    const src = `/** a ${em} b */\nconst x = "https://github.com"; // c ${em} d\n{/* e ${em} f */}<p>Hi</p>`;
    expect(outsideComments(src)).toBe('\nconst x = "https://github.com"; \n<p>Hi</p>');
    expect(dashesIn(src)).toHaveLength(3);
  });

  it("names each account's kind and how many of its repositories the app reads", () => {
    expect(choiceLine({ accountType: "Organization", repositorySelection: "all" })).toBe("Organisation · All repositories");
    expect(choiceLine({ accountType: "User", repositorySelection: "selected" })).toBe("Personal · Selected repositories");
    expect(choiceLine({ accountType: null, repositorySelection: null })).toBe("GitHub account · Selected repositories");
    expect(`${CHOOSER_COPY.intro} Fernhill Plants${CHOOSER_COPY.introEnd}`).toBe(
      "The YouGrow app is already installed on these. Pick one to connect to Fernhill Plants, or install it on another account.",
    );
  });

  it("says why an install the person sees only part of isn't listed, one or several", () => {
    expect(partialLine(1)).toBe("1 more install isn't listed because you can see only some of its repositories. Ask whoever manages it on GitHub.");
    expect(partialLine(2)).toBe(
      "2 more installs aren't listed because you can see only some of their repositories. Ask whoever manages them on GitHub.",
    );
    for (const n of [1, 2]) {
      expect(dashesIn(partialLine(n))).toEqual([]);
      expect(aiTellsIn(partialLine(n))).toEqual([]);
    }
  });
});
