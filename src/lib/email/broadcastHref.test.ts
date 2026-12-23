import { describe, expect, it } from "vitest";
import { broadcastHref } from "./broadcastHref";

describe("where a broadcast is seen", () => {
  it("is its launch's Broadcasts tab, or the newsletter's This week page", () => {
    expect(broadcastHref({ campaignId: "cmp_1" })).toBe("/admin/launches/cmp_1/broadcasts");
    expect(broadcastHref({ campaignId: null, newsletterId: "ws_nl" })).toBe("/admin/workspace/ws_nl/weekly");
    expect(broadcastHref({ campaignId: null })).toBe("/admin/analytics/email");
  });
});
