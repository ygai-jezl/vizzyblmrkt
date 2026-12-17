import { afterEach, describe, expect, it, vi } from "vitest";
import { KITS } from "@/lib/looks/testing/kits";
import { pageTokens, type PageTokens } from "@/lib/looks/tokens";
import type { Campaign } from "@/lib/types/campaign";
import type { Tenant } from "@/lib/types/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { PAGE_WEIGHT_BUDGET } from "../blocks/layouts";
import { PageDraftSchema, type PageDraft } from "../blocks/schema";
import { CHECK_WORDS } from "../words";
import { pageChecks, stopsPublish, type CheckInput } from "./checks";
import { runPageChecks } from "./checkRunner";

// What stops Publish and what is advice: the same floor for every brand.

const draft = (heroPatch: Record<string, unknown> = {}, footerPatch: Record<string, unknown> = {}): PageDraft =>
  PageDraftSchema.parse({
    look: "clean",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "", heading: "Plants that tell you when they're thirsty", lede: "", button: "Join", ...heroPatch },
      { id: "waitlist", kind: "waitlist", heading: "Be first in line", line: "" },
      { id: "count", kind: "count", hidden: false, line: "Join {count} others" },
      { id: "proof", kind: "proof", hidden: false, quotes: [] },
      { id: "faq", kind: "faq", hidden: false, items: [] },
      { id: "footer", kind: "footer", line: "Fernhill Plants", contact: "", ...footerPatch },
    ],
  });

const tokens = pageTokens(KITS[0]![1], "clean")!;
const input = (over: Partial<CheckInput> = {}): CheckInput => ({
  draft: draft(),
  tokens,
  privacy: { own: true, fallback: true },
  consent: { copyShows: true, formHas: true },
  weightBytes: 20_000,
  privacyPlace: "Settings › Sending",
  ...over,
});
const codes = (checks: ReturnType<typeof pageChecks>) => checks.map((c) => `${c.code}:${c.stops ? "stops" : "advice"}`);

describe("pageChecks", () => {
  it("finds nothing on a page with the brand's own privacy link and consent words", () => {
    expect(pageChecks(input())).toEqual([]);
  });

  it("stops Publish with no privacy link at all, and says where to add one", () => {
    const checks = pageChecks(input({ privacy: { own: false, fallback: false } }));
    expect(codes(checks)).toEqual(["privacy:stops"]);
    expect(checks[0]!.message).toBe("Add your privacy policy link in Settings › Sending first: every page we host links to it.");
    expect(stopsPublish(checks)).toBe(true);
  });

  it("advises adding your own when only the copy's default link is there", () => {
    const checks = pageChecks(input({ privacy: { own: false, fallback: true } }));
    expect(codes(checks)).toEqual(["privacy:advice"]);
    expect(stopsPublish(checks)).toBe(false);
  });

  it("stops Publish when the copy shows consent words and the form has none, and advises when the copy has them off", () => {
    expect(codes(pageChecks(input({ consent: { copyShows: true, formHas: false } })))).toEqual(["consent:stops"]);
    expect(codes(pageChecks(input({ consent: { copyShows: false, formHas: false } })))).toEqual(["consent:advice"]);
  });

  it("stops Publish on text that doesn't read, or a look this build doesn't know", () => {
    const grey: PageTokens = { ...tokens, muted: "#CCCCCC", ground: "#FFFFFF" };
    expect(codes(pageChecks(input({ tokens: grey })))).toEqual(["contrast:stops"]);
    expect(codes(pageChecks(input({ tokens: null })))).toEqual(["contrast:stops"]);
  });

  it("stops Publish without a heading", () => {
    expect(codes(pageChecks(input({ draft: draft({ heading: "" }) })))).toEqual(["heading:stops"]);
  });

  it("stops Publish on a contact that isn't a safe link", () => {
    const d = draft();
    const bad = { ...d, blocks: d.blocks.map((b) => (b.kind === "footer" ? { ...b, contact: "javascript:alert(1)" } : b)) } as PageDraft;
    expect(codes(pageChecks(input({ draft: bad })))).toEqual(["link:stops"]);
  });

  it("advises on house words, naming the field and block", () => {
    const checks = pageChecks(input({ draft: draft({ lede: "Grow more — water less" }) }));
    expect(codes(checks)).toEqual(["house_words:advice"]);
    expect(checks[0]).toMatchObject({ blockId: "hero", message: "The Hero's line in Hero has a dash as punctuation or a phrase that reads as written by AI. Reword it." });
  });

  it("on a quote, says to edit or remove it yourself, since quotes stay word for word", () => {
    const d = draft();
    const quoted = { ...d, blocks: d.blocks.map((b) => (b.kind === "proof" ? { ...b, quotes: [{ quote: "Grew back — every time", name: "Sam", from: "Bristol" }] } : b)) } as PageDraft;
    const checks = pageChecks(input({ draft: quoted }));
    expect(codes(checks)).toEqual(["house_words:advice"]);
    expect(checks[0]!.message).toBe("A quote in Proof has a dash as punctuation or a phrase that reads as written by AI. Quotes stay word for word, so edit or remove it yourself.");
  });

  it("advises on weight past the budget", () => {
    expect(codes(pageChecks(input({ weightBytes: PAGE_WEIGHT_BUDGET + 1 })))).toEqual(["weight:advice"]);
  });

  it("lists what stops first", () => {
    const checks = pageChecks(input({ privacy: { own: false, fallback: true }, draft: draft({ heading: "" }) }));
    expect(codes(checks)).toEqual(["heading:stops", "privacy:advice"]);
  });
});

describe("the checks' words", () => {
  it("use no dashes as punctuation and none of the AI tells", () => {
    for (const [k, v] of Object.entries(CHECK_WORDS)) {
      expect(dashesIn(v), k).toEqual([]);
      expect(aiTellsIn(v), k).toEqual([]);
    }
  });
});

describe("runPageChecks", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ctx = { tenantId: "ten_fern", region: "us" as const, source: "system" as const };
  const campaign = { id: "sensor", waitlistName: "Sensor" } as Campaign;

  it("reads the brand's own privacy link and the copy's default", async () => {
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
    const none = await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill" } as Tenant);
    expect(codes(none)).toContain("privacy:stops");
    const own = await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill", emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" } } as unknown as Tenant);
    expect(codes(own).filter((c) => c.startsWith("privacy"))).toEqual([]);
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "https://yougrow.example/privacy");
    expect(codes(await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill" } as Tenant))).toContain("privacy:advice");
  });

  it("advises when this copy shows no consent words", async () => {
    vi.stubEnv("CONSENT_WORDING_ENABLED", "");
    const checks = await runPageChecks(ctx, draft(), campaign, { tenantName: "Fernhill", emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" } } as unknown as Tenant);
    expect(codes(checks)).toEqual(["consent:advice"]);
  });
});
