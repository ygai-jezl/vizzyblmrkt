import { describe, expect, it } from "vitest";
import { partCount, partsLeftWords, partWords, textPart } from "./parts";

// Long text read in parts (K's Work slice): get_plan's 20,000 characters and get_work's 8,000.

describe("text in parts", () => {
  it("gives every character once, in order, each part within its size", () => {
    const text = Array.from({ length: 300 }, (_, i) => `Line ${i}: a made up step of the plan.`).join("\n");
    const n = partCount(text, 1000);
    const parts = Array.from({ length: n }, (_, i) => textPart(text, 1000, i + 1)!);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    for (const p of parts) {
      expect(p.text.length).toBeLessThanOrEqual(1000);
      expect(p.of).toBe(n);
    }
    // A part ends at a line break when one is near its end.
    expect(parts[0]!.text.endsWith("\n")).toBe(true);
  });

  it("never cuts a character in two, and cuts a line with no break where it must", () => {
    const text = "😀".repeat(1500);
    const parts = [1, 2, 3, 4].map((n) => textPart(text, 1001, n)).filter((p) => p !== null);
    expect(parts.map((p) => p!.text).join("")).toBe(text);
    for (const p of parts) expect(p!.text.charCodeAt(p!.text.length - 1)).not.toBe(0xd83d);
    expect(textPart("x".repeat(25), 10, 3)).toEqual({ text: "xxxxx", n: 3, of: 3 });
  });

  it("answers null past the last part, and words for where a part is", () => {
    expect(textPart("short", 100, 1)).toEqual({ text: "short", n: 1, of: 1 });
    expect(textPart("short", 100, 2)).toBeNull();
    expect(textPart("short", 100, 0)).toBeNull();
    expect(partCount("", 100)).toBe(1);
    expect(partWords({ n: 1, of: 1 })).toBe("The whole text");
    expect(partWords({ n: 2, of: 5 })).toBe("Part 2 of 5");
    expect(partsLeftWords({ n: 2, of: 5 })).toBe("3 more parts");
    expect(partsLeftWords({ n: 4, of: 5 })).toBe("1 more part");
    expect(partsLeftWords({ n: 5, of: 5 })).toBeNull();
  });
});
