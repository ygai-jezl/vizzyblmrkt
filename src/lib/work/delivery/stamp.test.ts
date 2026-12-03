import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isStamped, stampedRefs } from "./stamp";

const TEMPLATE = readFileSync(join(process.cwd(), ".github", "pull_request_template.md"), "utf8");

describe("the Work task line", () => {
  it("names nothing when the template's own comment is left in", () => {
    expect(TEMPLATE).toMatch(/^Work task: <!--/m);
    expect(stampedRefs(TEMPLATE)).toEqual([]);
  });

  it("reads one ref, once the comment is replaced", () => {
    const body = TEMPLATE.replace(/^Work task: <!--[\s\S]*?-->/m, "Work task: 73");
    expect(stampedRefs(body)).toEqual([73]);
    expect(isStamped(body, 73)).toBe(true);
  });

  it("reads several refs, with or without a #, on one line or several", () => {
    expect(stampedRefs("Fixes the chip.\n\nWork task: 41, #42 and 43\nwork task: #44")).toEqual([41, 42, 43, 44]);
    expect(stampedRefs("Work task: #41")).toEqual([41]);
    expect(isStamped("Work task: #41", 41)).toBe(true);
  });

  it("names none without the line, and not a different task", () => {
    expect(stampedRefs("Closes #41 and fixes 42.")).toEqual([]);
    expect(stampedRefs(null)).toEqual([]);
    expect(stampedRefs("")).toEqual([]);
    expect(isStamped("Work task: 76", 77)).toBe(false);
  });

  it("stops at the first word that isn't a ref, and ignores refs inside a comment", () => {
    expect(stampedRefs("Work task: 12 (the delivery line) 13")).toEqual([12]);
    expect(stampedRefs("Work task: <!-- 12 --> 14")).toEqual([14]);
    expect(stampedRefs("Work task: 0, 1234567, 15")).toEqual([]);
    expect(stampedRefs("Work task: 9 9 9")).toEqual([9]);
    expect(stampedRefs("Work task: <!-- never closed 12")).toEqual([]);
  });
});
