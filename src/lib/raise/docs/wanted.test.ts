import { describe, expect, it } from "vitest";
import { logToolWanted, looksLikeKey, wantedSlug } from "./wanted";

describe("the tool a person names", () => {
  it("refuses words that look like a key", () => {
    for (const k of ["sk_test_51Habc", "rk_live_xyz", "my key is pk_123", "abcdefghijklmnopqrstuvwx", "https://dashboard.example.test/keys/12345"]) expect(looksLikeKey(k), k).toBe(true);
    for (const t of ["Paddle", "our till, then a spreadsheet", "Lemon Squeezy", "QuickBooks Online", "risk_free accounts"]) expect(looksLikeKey(t), t).toBe(false);
  });

  it("keeps a slug from the fixed list, else other", () => {
    expect(wantedSlug("We use Paddle")).toBe("paddle");
    expect(wantedSlug("lemon squeezy")).toBe("lemon_squeezy");
    expect(wantedSlug("Quick Books")).toBe("quickbooks");
    expect(wantedSlug("GoCardless and Xero")).toBe("gocardless");
    expect(wantedSlug("a spreadsheet")).toBe("other");
    // A word inside another isn't a tool: "usage" isn't Sage.
    expect(wantedSlug("usage based billing")).toBe("other");
  });

  it("logs the evidence key and the slug, never the words", () => {
    const lines: Record<string, unknown>[] = [];
    logToolWanted("recurring_revenue", "Paddle, the account for sam@example.com", (l) => lines.push(l));
    expect(lines).toEqual([{ severity: "INFO", message: "[raise] a tool someone wants", event: "raise_tool_wanted", evidence: "recurring_revenue", tool: "paddle" }]);
    expect(JSON.stringify(lines)).not.toContain("example.com");
  });
});
