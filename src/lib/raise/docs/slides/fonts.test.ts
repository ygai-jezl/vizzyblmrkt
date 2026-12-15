import { describe, expect, it, vi } from "vitest";
import { fontStackFor } from "@/lib/content/fonts";
import { firstFamily, slidesFontFor, SLIDES_FALLBACK_FONT } from "./fonts";

// The font a Slides copy names: the brand's when Slides has it, its free match, else Inter, saying
// which. Google Fonts is never asked here: the check is a stub.

describe("the font a Google Slides copy uses", () => {
  it("reads the first family of a deck's CSS stack, and none for the device's own font", () => {
    expect(firstFamily(fontStackFor("Gilroy"))).toBe("Gilroy");
    expect(firstFamily(fontStackFor("Open Sans"))).toBe("Open Sans");
    expect(firstFamily(fontStackFor("Roboto"))).toBe("Roboto");
    expect(firstFamily(fontStackFor(null))).toBeNull();
    expect(firstFamily(fontStackFor("System"))).toBeNull();
  });

  it("keeps a Google family or one Slides has, without asking", async () => {
    const isGoogle = vi.fn(async () => false);
    expect(await slidesFontFor(fontStackFor("Montserrat"), isGoogle)).toEqual({ family: "Montserrat", swappedFrom: null });
    expect(await slidesFontFor(fontStackFor("Georgia"), isGoogle)).toEqual({ family: "Georgia", swappedFrom: null });
    expect(await slidesFontFor(fontStackFor("Arial"), isGoogle)).toEqual({ family: "Arial", swappedFrom: null });
    expect(await slidesFontFor(fontStackFor(null), isGoogle)).toEqual({ family: SLIDES_FALLBACK_FONT, swappedFrom: null });
    expect(isGoogle).not.toHaveBeenCalled();
  });

  it("swaps a paid family for its free match, and says so", async () => {
    expect(await slidesFontFor(fontStackFor("Gilroy"), async () => false)).toEqual({ family: "Plus Jakarta Sans", swappedFrom: "Gilroy" });
  });

  it("asks Google Fonts about a family no table knows, and falls back to Inter when it hasn't it", async () => {
    expect(await slidesFontFor(fontStackFor("Bricolage Grotesque"), async (f) => f === "Bricolage Grotesque")).toEqual({ family: "Bricolage Grotesque", swappedFrom: null });
    expect(await slidesFontFor(fontStackFor("Made Up Brand Sans"), async () => false)).toEqual({ family: "Inter", swappedFrom: "Made Up Brand Sans" });
    expect(await slidesFontFor(fontStackFor("Made Up Brand Sans"), async () => Promise.reject(new Error("offline")))).toEqual({ family: "Inter", swappedFrom: "Made Up Brand Sans" });
  });
});
