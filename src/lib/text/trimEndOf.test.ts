import { describe, expect, it } from "vitest";
import { trimEndOf } from "./trimEndOf";

describe("trimEndOf", () => {
  it("takes the run at the end off, and nothing else", () => {
    expect(trimEndOf("/blog//", "/")).toBe("/blog");
    expect(trimEndOf("//blog/a", "/")).toBe("//blog/a");
    expect(trimEndOf("///", "/")).toBe("");
    expect(trimEndOf("", "/")).toBe("");
    expect(trimEndOf("14.200", "0")).toBe("14.2");
  });

  it("passes a long run in the middle once", () => {
    const text = `/a${"/".repeat(5_000_000)}x`;
    const began = performance.now();
    expect(trimEndOf(text, "/")).toHaveLength(text.length);
    expect(trimEndOf(`${text}///`, "/")).toHaveLength(text.length);
    expect(performance.now() - began).toBeLessThan(1_000);
  });
});
