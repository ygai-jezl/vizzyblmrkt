import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Broadcast } from "@/lib/types/broadcast";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { BroadcastsView } = await import("./BroadcastsView");

const email = (over: Partial<Broadcast>): Broadcast => ({ id: "b_1", tenantId: "ten_tidewell", campaignId: "lau_1", name: "June rides", subject: "June rides", body: "<p>Hi</p>", status: "failed", createdAt: "2026-12-01T09:00:00.000Z", ...over });
const list = (over: Partial<Broadcast>) => renderToStaticMarkup(createElement(BroadcastsView, { campaignId: "lau_1", initial: [email(over)] })).replace(/&#x27;/g, "'");

describe("a launch's emails", () => {
  it("say under a failed one why it didn't go", () => {
    expect(list({ lastError: "brand_stopped" })).toContain("This brand was stopped when it was due, so it wasn't sent.");
    // A code nobody has words for still says something a person can act on.
    expect(list({ lastError: "send:500" })).toContain("Couldn't send it. Please try again.");
    // An old reason on one that has gone since says nothing.
    expect(list({ status: "sent", lastError: "brand_stopped" })).not.toContain("This brand was stopped");
    expect(list({ lastError: null })).not.toContain("Couldn't send it.");
  });
});
