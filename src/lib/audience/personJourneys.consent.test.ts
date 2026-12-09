import { describe, expect, it } from "vitest";
import { sendNote, stopText } from "./personJourneys";
import { WHY_SENTENCE } from "@/lib/consent/words";

// A send the consent record stopped (CONSENT_CHECK_ENABLED, piece F2) says why in plain words.
describe("the consent record's reasons, on a person's journeys", () => {
  it("say why a journey stopped and an email was skipped", () => {
    expect(stopText("consent: unsubscribed")).toBe(WHY_SENTENCE.unsubscribed);
    expect(stopText("consent: topic_off")).toBe(WHY_SENTENCE.topic_off);
    expect(sendNote({ status: "skipped", reason: "consent: withdrew" })).toBe(WHY_SENTENCE.withdrew);
    // Anything else reads as before.
    expect(stopText("consent: nonsense")).toBe("consent: nonsense");
    expect(stopText("unsubscribed")).toBe("They unsubscribed from these emails");
  });
});
