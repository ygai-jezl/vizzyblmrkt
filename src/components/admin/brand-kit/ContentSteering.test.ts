import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChannelSteeringState } from "@/lib/distribute/feedback/steeringState";
import { ContentSteering } from "./ContentSteering";

const evidence = (support: number, meanLift?: number) => ({ clusterId: "c", support, meanLift, samplePostIds: [] });
const channel: ChannelSteeringState = {
  channel: "linkedin",
  directive: "Open with what went wrong, then the fix.",
  perform: [
    { text: "What went wrong first", support: 4, meanLift: 0.38 },
    { text: "One number in the first line", support: 3 },
  ],
  avoid: [],
  sampleCount: 7,
  activeVersion: 1,
  latestVersion: 1,
  pinnedVersion: null,
  frozen: false,
  versions: [
    { id: "v1", tenantId: "ten_kiln", channel: "linkedin", version: 1, perform: [], avoid: [], judgeRationale: "", evidence: [evidence(4, 2.5), evidence(3), evidence(1)], createdBy: "auto", createdAt: "2026-12-30T12:00:00.000Z" },
  ],
};

describe("what a learned pattern has to show for itself", () => {
  it("is how many posts there are of its kind, and how much more engagement for each view they typically got", () => {
    const html = renderToStaticMarkup(createElement(ContentSteering, { initialChannels: [channel] }));
    for (const words of ["4 posts · 38% above your usual rate", "4 posts · 250% above your usual rate"]) expect(html).toContain(words);
    // Not all seven are proof of it: some of them may have done no better than usual.
    expect(html).toContain("v1 · from 7 posts");
    // With nothing to measure against (its usual post gets none), only how many.
    expect(html.match(/>3 posts</g)).toHaveLength(2);
    expect(html).toContain(">1 post<");
  });
});
