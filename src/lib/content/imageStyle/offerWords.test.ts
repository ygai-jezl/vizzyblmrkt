import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { IMAGE_STYLE_CHANNELS } from "@/lib/types/imageStyle";
import { channelInWords, STYLE_OFFER_WORDS as OFFER } from "./offerWords";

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
