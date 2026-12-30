import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINK_TAGS_WORDS as W } from "@/lib/linkTags/words";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/** Insights › Content, "what brings signups": by utm_campaign today, by the link they came by with LINK_TAGS_ENABLED on. */

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not_found");
  },
}));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => ({ tenantId: "ten_kiln", region: "us", source: "session", userId: "usr_1", role: "member" }) }));
vi.mock("@/lib/tenant", async (orig) => {
  const real = await orig<typeof import("@/lib/tenant")>();
  return { ...real, forTenant: (ctx: Parameters<typeof real.forTenant>[0]) => real.forTenant(ctx, h.db as FakeFirestore) };
});

const { default: InsightsContentPage } = await import("./page");

let db: FakeFirestore;
/** The second card, as a browser gets it. */
async function card(): Promise<string> {
  const html = renderToStaticMarkup(await InsightsContentPage());
  return html.slice(html.indexOf("Content", html.indexOf("Where signups come from")), html.indexOf("What&#x27;s going out"));
}
const signup = (id: string, utm: object) => db.seed("signups", id, { tenantId: "ten_kiln", campaignId: "cmp_a", status: "verified_active", createdAt: new Date().toISOString(), utm });

beforeEach(() => {
  for (const on of ["NAV_V2", "NAV_V2_PHASE2", "NAV_V2_PHASE3", "NAV_V2_PHASE4", "INSIGHTS_HUB"]) vi.stubEnv(`NEXT_PUBLIC_${on}_ENABLED`, "true");
  db = new FakeFirestore();
  h.db = db;
});
afterEach(() => vi.unstubAllEnvs());

const came = () => {
  db.seed("broadcasts", "nl_4", { tenantId: "ten_kiln", campaignId: null, name: "Issue 4", subject: "New glazes", body: "b", status: "sent", audienceMode: "newsletter", linkTag: "yg-7k2m9qab", createdAt: "2026-11-03T09:00:00.000Z" });
  signup("a", { source: "newsletter", campaign: "new-glazes", content: "yg-7k2m9qab" });
  signup("b", { source: "newsletter", campaign: "new-glazes", content: "yg-7k2m9qab" });
  signup("c", { source: "linkedin", campaign: "team-days", content: "yg-c4d5e6f7" });
  signup("d", { source: "linkedin", campaign: "autumn-fair" });
};

describe("with LINK_TAGS_ENABLED on", () => {
  beforeEach(() => vi.stubEnv("LINK_TAGS_ENABLED", "true"));

  it("lists each post and email by name, one that matches nothing here in plain words, and other links by campaign", async () => {
    came();
    const html = await card();
    expect([...html.matchAll(/<li[^>]*><span[^>]*>(.*?)<\/span><span[^>]*>(\d+)<\/span><\/li>/g)].map((m) => `${m[1]}: ${m[2]}`)).toEqual(["Newsletter “New glazes”: 2", `${W.noMatch}: 1`, "autumn-fair: 1"]);
    expect(html).toContain("Content that brings signups");
    expect(html).not.toContain("utm_");
    expect(html).not.toContain("yg-");
  });

  it("says where to turn the tags on when there is nothing to list, not to add them by hand", async () => {
    const html = (await card()).replace(/<[^>]+>/g, "");
    expect(html).toContain("No signups from a tagged post or email in the last 30 days. YouGrow tags the links in what you send when the box on Overview is ticked.");
    expect(html).not.toContain("utm_");
  });
});

describe("with LINK_TAGS_ENABLED off", () => {
  it("lists the campaigns as it does today", async () => {
    came();
    expect(await card()).toContain(
      '<ul class="space-y-1 text-sm"><li class="flex justify-between gap-3"><span class="truncate">new-glazes</span><span class="tabular-nums">2</span></li><li class="flex justify-between gap-3"><span class="truncate">team-days</span><span class="tabular-nums">1</span></li><li class="flex justify-between gap-3"><span class="truncate">autumn-fair</span><span class="tabular-nums">1</span></li></ul>',
    );
  });

  it("asks for utm_campaign by hand as it does today", async () => {
    const html = await card();
    expect(html).toContain("Content campaigns that bring signups");
    expect(html).toContain("by utm_campaign");
    expect(html).toContain(
      'None tagged yet. Add <code class="text-xs">utm_campaign</code> (and a source like linkedin or newsletter) to the links in your posts and newsletters to see which ones bring people in.',
    );
  });
});
