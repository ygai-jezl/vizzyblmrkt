import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { invitesStoppedText, invitesUnsureText } from "@/lib/invites/lockText";
import type { InviteWave } from "@/lib/types/invite";
import { InvitesClient, type LaunchInvitesView, type WaveProgress } from "./InvitesClient";

// The waves on a launch's Invites tab, as the server renders them.
const progress = (over: Partial<WaveProgress> = {}): WaveProgress => ({ queued: 0, invited: 2, signedUp: 1, activated: 0, skipped: 0, stopped: 0, unsure: 0, failed: 0, ...over });
const page = (p: WaveProgress) => {
  const wave = { id: "wave_1", name: "Wave 1", status: "sent", size: 5, authoredBy: "human", sentAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-01T09:00:00.000Z" } as InviteWave;
  const initial = { lock: null, lockText: null, connections: [], funnel: { waitlisted: 9, verified: 8, invited: 2, signedUp: 1, activated: 0 }, waiting: 3, waves: [{ ...wave, progress: p }], defaults: {}, tags: [] } as unknown as LaunchInvitesView;
  return renderToStaticMarkup(createElement(InvitesClient, { campaignId: "beta", initial, canSend: true, myEmail: null })).replace(/&#x27;/g, "'");
};

describe("a wave's people", () => {
  it("says which weren't sent because the brand was stopped, apart from the ones skipped", () => {
    const both = page(progress({ skipped: 5, stopped: 3 }));
    expect(both).toContain("2 skipped");
    expect(both).toContain("3 invites weren't sent, because this brand was stopped when they were due. A new wave can invite those people.");
    const only = page(progress({ skipped: 1, stopped: 1 }));
    expect(only).not.toContain("skipped");
    expect(only).toContain("1 invite wasn't sent, because this brand was stopped when it was due. A new wave can invite that person.");
    const unsure = page(progress({ skipped: 6, stopped: 3, unsure: 2 }));
    expect(unsure).toContain("1 skipped");
    expect(unsure).toContain("3 invites weren't sent, because this brand was stopped when they were due.");
    expect(unsure).toContain("2 invites may have gone out, as they were on their way when this brand was stopped. A new wave can invite those people again, so they could get it twice.");
    const alone = page(progress({ skipped: 1, unsure: 1 }));
    expect(alone).toContain("1 invite may have gone out, as it was on its way when this brand was stopped.");
    for (const words of ["skipped", "wasn't sent", "weren't sent"]) expect(alone).not.toContain(words);
    const none = page(progress({ skipped: 4 }));
    expect(none).toContain("4 skipped");
    expect(none).not.toContain("this brand was stopped");
  });

  it("keeps the house rules", () => {
    for (const words of [invitesStoppedText, invitesUnsureText]) {
      for (const n of [1, 1_200]) {
        expect(dashesIn(words(n))).toEqual([]);
        expect(aiTellsIn(words(n))).toEqual([]);
      }
    }
  });
});
