import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { IMAGE_STYLE_CHANNELS, type StoredImageStyle } from "@/lib/types/imageStyle";
import { channelInWords, channelsSuggested, STYLE_OFFER_WORDS as OFFER } from "./offerWords";

/** The words of a style offer on Image style (Work task 54). */
describe("a style offer's words", () => {
  it("read as sentences for every channel, in house style", () => {
    for (const ideas of [true, false]) {
      for (const channel of IMAGE_STYLE_CHANNELS.map((c) => channelInWords(c, ideas))) {
        for (const text of [OFFER.title("Soft 3D", channel), OFFER.why({ times: 4, of: 5 }, channel), OFFER.used("Soft 3D", channel), OFFER.kept(channel), OFFER.bareArt]) {
          expect(dashesIn(text), text).toEqual([]);
          expect(aiTellsIn(text), text).toEqual([]);
        }
      }
    }
    expect(OFFER.title("Soft 3D", channelInWords("linkedin", false))).toBe("Use Soft 3D for LinkedIn?");
    expect(OFFER.why({ times: 4, of: 5 }, "LinkedIn")).toBe("Your team picked it 4 of the last 5 times it chose a style for LinkedIn.");
    expect(OFFER.keep("Natural photo")).toBe("Keep Natural photo");
    expect(OFFER.keep(null)).toBe("Keep today's presets");
    expect(OFFER.kept("LinkedIn")).toBe("Kept as it is. YouGrow won't ask about LinkedIn again for 30 days.");
    expect([channelInWords("launchEmail", false), channelInWords("launchEmail", true)]).toEqual(["launch email heroes", "waitlist email heroes"]);
  });
});

describe("what Vizzy suggests when the brand's default stays", () => {
  const brand = { defaultStyleId: "line_art", channels: { instagram: "illustration" } } as StoredImageStyle;
  const words = (s: Parameters<typeof channelsSuggested>[0], b: StoredImageStyle | null = brand) => channelsSuggested(s, b, true);

  it("is each style beside the channels that would change to it, in the page's order", () => {
    expect(words({ defaultStyleId: "line_art", channels: { linkedin: "soft_3d" } })).toBe("Soft 3D for LinkedIn");
    expect(words({ defaultStyleId: "line_art", channels: { launchEmail: "natural_photo", x: "soft_3d", linkedin: "soft_3d", newsletter: "soft_3d" } })).toBe("Soft 3D for LinkedIn, X and newsletter images, Natural photo for waitlist email heroes");
    // One that already has it, by itself or as the default, wouldn't change.
    expect(words({ defaultStyleId: "line_art", channels: { instagram: "illustration", x: "line_art", linkedin: "soft_3d" } })).toBe("Soft 3D for LinkedIn");
  });

  it("is nothing for a new default, for a brand with no style yet, or where nothing would change", () => {
    expect(words({ defaultStyleId: "soft_3d", channels: { linkedin: "natural_photo" } })).toBeNull();
    expect(words({ defaultStyleId: "line_art", channels: { linkedin: "soft_3d" } }, null)).toBeNull();
    expect(words({ defaultStyleId: "line_art", channels: { linkedin: "soft_3d" } }, { defaultStyleId: null, channels: { x: "line_art" } } as StoredImageStyle)).toBeNull();
    expect(words({ defaultStyleId: "line_art" })).toBeNull();
    expect(words({ defaultStyleId: "line_art", channels: { instagram: "illustration" } })).toBeNull();
  });
});
