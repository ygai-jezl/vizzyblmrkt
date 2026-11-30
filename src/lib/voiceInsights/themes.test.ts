import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { EmailJob } from "@/lib/types/emailJob";
import { voiceThemesDocId, type VoiceThemesDoc } from "@/lib/types/voiceThemes";
import { buildThemes, checkThemes, rebuildDueThemes, summaryRows, THEMES, themeIdOf, type SummaryRow } from "./themes";
import { NO_THEMES_YET, noteSummaryForThemes, stripSignupFromThemes, themePeople, themesForExport, themesForLaunch } from "./themeRecords";
import { forTenant } from "@/lib/tenant";
import { summarizeChat } from "./service";
import { runVoiceInsightsLane } from "./lane";
import { LANE } from "./tick";

// The external audience is out of scope here (the erase reaches it last).
vi.mock("@/lib/mailchimp", () => ({ removeSignupFromAudience: vi.fn(async () => ({ ok: true })) }));
// The erase takes a summed up chat out of brand search: an in-memory index stands in.
const search = vi.hoisted(() => ({ removed: [] as string[], fail: false }));
vi.mock("@/lib/tenant/searchIndex", () => ({
  searchStoreFor: () => ({
    removeSource: async (key: string) => {
      if (search.fail) throw new Error("search database unavailable");
      search.removed.push(key);
    },
  }),
}));

/** Made-up people only. */
const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "system" };
const tenant = { id: "ten_A", tenantName: "Fernhill", region: "eu" } as unknown as Tenant;
const VT = voiceThemesDocId("spring");
const NOW = Date.parse("2026-11-28T10:00:00Z");

const PEOPLE = [
  { first: "Alex", last: "Moss", summary: "Grows herbs on a balcony and buys plants at a Saturday market." },
  { first: "Priya", last: "Shah", summary: "Has a small balcony and wants plants that cope with wind." },
  { first: "Noor", last: "Haddad", summary: "Buys seedlings at the market and wants care tips by email." },
  { first: "Sam", last: "Okafor", summary: "Lives in a flat with a balcony and grows tomatoes in pots." },
];

let db: FakeFirestore;
function seedLaunch(n = PEOPLE.length, themes?: Partial<VoiceThemesDoc>) {
  db = new FakeFirestore();
  db.seed("tenants", "ten_A", { tenantName: "Fernhill", region: "eu" });
  db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring sale", createdAt: "2026-11-01T00:00:00Z" });
  PEOPLE.slice(0, n).forEach((p, i) =>
    db.seed("signups", `su${i + 1}`, {
      tenantId: "ten_A",
      campaignId: "spring",
      firstName: p.first,
      lastName: p.last,
      email: `${p.first.toLowerCase()}@example.com`,
      createdAt: "2026-11-27T08:00:00Z",
      aiConversation: {
        completed: true,
        transcript: [{ role: "user", text: `A secret word only in the chat ${i}` }],
        capturedAt: "2026-11-27T09:00:00.000Z",
        bonusApplied: false,
        notice: "v1",
        insight: { summary: p.summary, topics: [], model: "m", promptVersion: 1, at: `2026-11-27T09:0${i}:00.000Z`, state: "done", tries: 1 },
      },
    }),
  );
  if (themes)
    db.seed("voice_themes", VT, {
      tenantId: "ten_A",
      campaignId: "spring",
      themes: [],
      chatsRead: 0,
      newSince: THEMES.EVERY,
      due: true,
      tries: 0,
      at: null,
      model: null,
      promptVersion: null,
      createdAt: "2026-11-27T00:00:00Z",
      ...themes,
    });
}
const themesDoc = () => db.raw("voice_themes", VT) as unknown as VoiceThemesDoc;
const rows = (): SummaryRow[] =>
  PEOPLE.map((p, i) => ({ signupId: `su${i + 1}`, summary: p.summary, at: `2026-11-27T09:0${i}:00.000Z`, person: { name: `${p.first} ${p.last}`, email: `${p.first.toLowerCase()}@example.com` } }));

beforeEach(() => {
  vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
  vi.stubEnv("VOICE_INSIGHTS_THEMES_ENABLED", "true");
  vi.stubEnv("USAGE_METER_ENABLED", "false");
});
afterEach(() => vi.unstubAllEnvs());

describe("checking the model's themes", () => {
  it("keeps themes several people's summaries rest on, most people first, each person once", () => {
    const out = checkThemes(
      {
        themes: [
          { label: "Buying at markets", ids: ["s1", "s3"] },
          { label: "Small spaces and balconies", ids: ["s1", "s2", "s4", "[s2]"] },
          // Only one person: not a theme.
          { label: "Wants care tips by email", ids: ["s3"] },
          // Ids that weren't sent are dropped.
          { label: "Growing tomatoes", ids: ["s4", "s99"] },
        ],
      },
      rows(),
    );
    expect(out.map((t) => [t.label, t.count])).toEqual([
      ["Small spaces and balconies", 3],
      ["Buying at markets", 2],
    ]);
    // Newest summary first within a theme.
    expect(out[0]!.signupIds).toEqual(["su1", "su2", "su4"]);
    expect(out[0]!.id).toBe(themeIdOf("Small spaces and balconies"));
  });

  it("drops a label that names someone, holds an AI tell or a scrubber mark, or is too long, and never rewrites it", () => {
    const out = checkThemes(
      {
        themes: [
          { label: "Priya and friends with balconies", ids: ["s1", "s2"] },
          { label: "alex@example.com and others", ids: ["s1", "s2"] },
          { label: "A seamless way to garden", ids: ["s1", "s2"] },
          { label: "Plants for [name]", ids: ["s1", "s2"] },
          { label: "x".repeat(THEMES.LABEL_MAX + 1), ids: ["s1", "s2"] },
          // A dash as punctuation becomes a comma (written as a code point, so no source line holds one).
          { label: `Buying at markets ${String.fromCharCode(0x2014)} weekly`, ids: ["s1", "s3"] },
        ],
      },
      rows(),
    );
    expect(out.map((t) => t.label)).toEqual(["Buying at markets, weekly"]);
  });

  it("fails closed on anything that isn't the shape asked for", () => {
    expect(checkThemes(null, rows())).toEqual([]);
    expect(checkThemes({ themes: "lots" }, rows())).toEqual([]);
    expect(checkThemes({ themes: [{ label: 3, ids: ["s1", "s2"] }] }, rows())).toEqual([]);
  });
});

describe("building a launch's themes", () => {
  // Newest summary first: s1 is su4, s2 su3, s3 su2 and s4 su1.
  const ANSWER = JSON.stringify({ themes: [{ label: "Small spaces and balconies", ids: ["s1", "s3", "s4"] }, { label: "Buying at markets", ids: ["s2", "s4"] }] });

  it("counts each summary toward the next build, due at every 10th", async () => {
    seedLaunch(0);
    for (let i = 1; i < THEMES.EVERY; i += 1) await noteSummaryForThemes(ctx, "spring", { db: db as never, nowMs: NOW });
    expect(themesDoc()).toMatchObject({ newSince: THEMES.EVERY - 1, due: false, themes: [] });
    await noteSummaryForThemes(ctx, "spring", { db: db as never, nowMs: NOW });
    expect(themesDoc()).toMatchObject({ newSince: THEMES.EVERY, due: true });
  });

  it("reads the summaries only, never what was said, and keeps labels, counts and sign-up ids", async () => {
    seedLaunch(4, {});
    const generate = vi.fn(async () => ANSWER);
    const out = await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate, nowMs: NOW });
    expect(out).toEqual({ ok: true, themes: 2, chatsRead: 4 });
    const prompt = String((generate.mock.calls[0] as unknown[])[0]);
    expect(prompt).toContain("[s4] Grows herbs on a balcony");
    expect(prompt).not.toContain("A secret word only in the chat");
    expect(prompt).not.toMatch(/su1|alex@example\.com/);
    // The brand's region: decision 23.
    expect((generate.mock.calls[0] as unknown[])[1]).toMatchObject({ region: "eu", usage: expect.anything() });
    expect(themesDoc()).toMatchObject({ chatsRead: 4, newSince: 0, due: false, tries: 0, at: "2026-11-28T10:00:00.000Z", promptVersion: 1 });
    expect(themesDoc().themes).toEqual([
      { id: themeIdOf("Small spaces and balconies"), label: "Small spaces and balconies", count: 3, signupIds: ["su4", "su2", "su1"] },
      { id: themeIdOf("Buying at markets"), label: "Buying at markets", count: 2, signupIds: ["su3", "su1"] },
    ]);
    expect(JSON.stringify(themesDoc())).not.toMatch(/Alex|Priya|example\.com|herbs/);
  });

  it("asks nothing when the launch isn't due, or has too few summaries", async () => {
    seedLaunch(4, { due: false });
    const generate = vi.fn(async () => ANSWER);
    expect(await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate })).toEqual({ ok: false, reason: "not_due" });
    seedLaunch(1, {});
    expect(await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate })).toEqual({ ok: false, reason: "too_few" });
    expect(themesDoc()).toMatchObject({ due: false, newSince: 0 });
    expect(generate).not.toHaveBeenCalled();
  });

  it(`tries ${THEMES.TRIES} times, then waits for ${THEMES.EVERY} more summaries`, async () => {
    seedLaunch(4, {});
    const generate = vi.fn(async () => null);
    for (let i = 1; i < THEMES.TRIES; i += 1) {
      expect(await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate })).toEqual({ ok: false, reason: "no_answer" });
      expect(themesDoc()).toMatchObject({ tries: i, due: true });
    }
    await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate });
    expect(themesDoc()).toMatchObject({ tries: 0, due: false, newSince: 0, themes: [] });
  });

  it("never puts back a sign-up erased while the model was asked", async () => {
    seedLaunch(4, {});
    // Noor (su3) is erased mid build: out of the themes, the sign-up deleted, out again (the erase worker's order).
    const generate = vi.fn(async () => {
      await stripSignupFromThemes(ctx, "spring", "su3", db as never);
      await forTenant(ctx, db as never).signups.delete("su3");
      await stripSignupFromThemes(ctx, "spring", "su3", db as never);
      return ANSWER;
    });
    const out = await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate, nowMs: NOW });
    expect(out).toEqual({ ok: true, themes: 1, chatsRead: 4 });
    // Buying at markets rested on Noor and Alex: with Noor gone it rests on one person, so it goes.
    expect(themesDoc().themes).toEqual([{ id: themeIdOf("Small spaces and balconies"), label: "Small spaces and balconies", count: 3, signupIds: ["su4", "su2", "su1"] }]);
    expect(JSON.stringify(themesDoc())).not.toContain("su3");
    expect(themesDoc().erasures).toBe(2);
  });

  it("writes without checking anyone again when no erase came in", async () => {
    seedLaunch(4, { erasures: 5 });
    const generate = vi.fn(async () => ANSWER);
    expect(await buildThemes(ctx, "spring", "Fernhill", { db: db as never, generate, nowMs: NOW })).toEqual({ ok: true, themes: 2, chatsRead: 4 });
    expect(themesDoc()).toMatchObject({ erasures: 5 });
  });

  it("is read by equality on the launch and the summary's state, newest first", async () => {
    seedLaunch(4);
    db.seed("signups", "other", { tenantId: "ten_B", campaignId: "spring", aiConversation: { insight: { summary: "x", state: "done", at: "2026-11-28T00:00:00Z" } } });
    db.seed("signups", "pending", { tenantId: "ten_A", campaignId: "spring", aiConversation: { insight: { summary: "", state: "pending", at: "2026-11-28T00:00:00Z" } } });
    expect((await summaryRows(ctx, "spring", db as never)).map((r) => r.signupId)).toEqual(["su4", "su3", "su2", "su1"]);
  });
});

describe("the lane with themes", () => {
  const CHAT = [{ role: "user", text: "I mostly grow herbs on my balcony." }];
  const INSIGHT = JSON.stringify({ points: [{ text: "Grows herbs on a balcony", quote: "grow herbs on my balcony" }], topics: [], fields: [] });
  const THEME = JSON.stringify({ themes: [{ label: "Small spaces and balconies", ids: ["s1", "s2"] }] });
  const tick = Date.parse("2026-11-28T09:00:00Z");
  const onTick = tick + ((((LANE.OFFSET - (Math.floor(tick / LANE.TICK_MS) % LANE.EVERY)) % LANE.EVERY) + LANE.EVERY) % LANE.EVERY) * LANE.TICK_MS;

  it("counts each chat it sums up and rebuilds the launch once 10 are in", async () => {
    seedLaunch(0);
    for (let i = 1; i <= THEMES.EVERY; i += 1)
      db.seed("signups", `new${i}`, {
        tenantId: "ten_A",
        campaignId: "spring",
        firstName: `Person${i}`,
        email: `person${i}@example.com`,
        createdAt: "2026-11-28T08:00:00Z",
        aiConversation: { completed: true, transcript: CHAT, capturedAt: "2026-11-28T08:30:00.000Z", bonusApplied: false, notice: "v1" },
        voiceInsightDue: true,
      });
    db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring sale", aiConversation: { enabled: true, leaderboardBonus: 0, readWithAi: true }, createdAt: "2026-11-01T00:00:00Z" });
    for (let i = 1; i <= THEMES.EVERY; i += 1) await summarizeChat(ctx, `new${i}`, {}, { db: db as never, tenant, generate: async () => INSIGHT, nowMs: NOW });
    expect(themesDoc()).toMatchObject({ newSince: THEMES.EVERY, due: true });

    const generate = vi.fn(async (prompt: string) => (prompt.includes("<summaries>") ? THEME : INSIGHT));
    const r = await runVoiceInsightsLane(
      { deadlineMs: onTick + 100_000 },
      { db: db as never, controlDb: db as never, clock: () => onTick, listTenants: async () => [tenant], generate: generate as never },
    );
    expect(r).toMatchObject({ brands: 1, summed: 0, themes: 1 });
    expect(themesDoc()).toMatchObject({ due: false, newSince: 0, chatsRead: THEMES.EVERY });
    expect(themesDoc().themes[0]).toMatchObject({ label: "Small spaces and balconies", count: 2 });
  });

  it("leaves themes alone with their switch off", async () => {
    seedLaunch(4, {});
    vi.stubEnv("VOICE_INSIGHTS_THEMES_ENABLED", "false");
    const generate = vi.fn(async () => THEME);
    const r = await runVoiceInsightsLane({ deadlineMs: onTick + 100_000 }, { db: db as never, controlDb: db as never, clock: () => onTick, listTenants: async () => [tenant], generate });
    expect(r.themes).toBeUndefined();
    expect(generate).not.toHaveBeenCalled();
    expect(await rebuildDueThemes(ctx, "Fernhill", { deadlineMs: onTick + 100_000, minStartMs: 0, clock: () => onTick }, { db: db as never, generate })).toBe(1);
  });
});

describe("erase, export and who is in a theme", () => {
  const stored = (): Partial<VoiceThemesDoc> => ({
    due: false,
    newSince: 3,
    chatsRead: 4,
    at: "2026-11-27T12:00:00.000Z",
    themes: [
      { id: "th_aaaaaaaaaaaa", label: "Small spaces and balconies", count: 3, signupIds: ["su4", "su2", "su1"] },
      { id: "th_bbbbbbbbbbbb", label: "Buying at markets", count: 1, signupIds: ["su3"] },
    ],
  });

  it("an erase takes the person out of each theme, and a theme left with nobody goes", async () => {
    seedLaunch(4, stored());
    expect(await stripSignupFromThemes(ctx, "spring", "su3", db as never)).toBe(true);
    expect(themesDoc().themes.map((t) => [t.label, t.count])).toEqual([["Small spaces and balconies", 3]]);
    expect(await stripSignupFromThemes(ctx, "spring", "su2", db as never)).toBe(true);
    expect(themesDoc().themes[0]).toMatchObject({ count: 2, signupIds: ["su4", "su1"] });
    // Again: nothing to do, but each erase counts, so a build running now checks who is still here.
    expect(await stripSignupFromThemes(ctx, "spring", "su2", db as never)).toBe(false);
    expect(themesDoc()).toMatchObject({ erasures: 3, chatsRead: 4 });
  });

  it("the erase worker stops before deleting the sign-up when its chat can't leave search, and finishes on the retry", async () => {
    seedLaunch(4, stored());
    db.seed("contacts", "ct_1", { tenantId: "ten_A", email: "noor@example.com", companyId: null, campaigns: [{ campaignId: "spring", signupId: "su3" }] });
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    const job = { id: "erase_1", payload: { contactId: "ct_1" } } as unknown as EmailJob;
    search.fail = true;
    try {
      await expect(processContactEraseJob(ctx, job, db as never)).rejects.toThrow("voice_chat_search_remove_failed");
    } finally {
      search.fail = false;
    }
    // Still there, so the retry knows which chat to take out.
    expect(db.raw("signups", "su3")).toBeDefined();
    expect(await processContactEraseJob(ctx, job, db as never)).toBe("done");
    expect(db.raw("signups", "su3")).toBeUndefined();
    expect(search.removed).toContain("voice_chat:su3");
  });

  it("the erase worker does it, whatever the switches say", async () => {
    seedLaunch(4, stored());
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "false");
    db.seed("contacts", "ct_1", { tenantId: "ten_A", email: "noor@example.com", companyId: null, campaigns: [{ campaignId: "spring", signupId: "su3" }] });
    const { processContactEraseJob } = await import("@/lib/crm/eraseWorker");
    expect(await processContactEraseJob(ctx, { id: "erase_1", payload: { contactId: "ct_1" } } as unknown as EmailJob, db as never)).toBe("done");
    expect(db.raw("signups", "su3")).toBeUndefined();
    expect(themesDoc().themes.map((t) => t.label)).toEqual(["Small spaces and balconies"]);
    // Their chat's summary left brand search, forced, with every switch off.
    expect(search.removed).toContain("voice_chat:su3");
  });

  it("deleting the launch deletes its themes", async () => {
    seedLaunch(4, stored());
    const { deleteLaunch } = await import("@/lib/tenant/launchDeletion");
    const admin = { ...ctx, source: "idtoken" as const, userId: "u_admin", role: "admin" as const };
    const out = await deleteLaunch(admin, "spring", {}, db as never, { put: async () => undefined });
    expect(db.raw("voice_themes", VT)).toBeUndefined();
    expect(out).toMatchObject({ deleted: { voiceThemes: 1 } });
  });

  it("the person's export lists the themes that hold their sign-up", async () => {
    seedLaunch(4, stored());
    expect(await themesForExport(ctx, [{ id: "su1", campaignId: "spring" }, { id: "su3", campaignId: "spring" }, { id: "x", campaignId: "gone" }], db as never)).toEqual([
      { campaignId: "spring", signupId: "su1", themes: ["Small spaces and balconies"] },
      { campaignId: "spring", signupId: "su3", themes: ["Buying at markets"] },
    ]);
  });

  it("the card shows labels and counts to anyone, and an admin opens a theme to its people, newest first", async () => {
    seedLaunch(4, stored());
    expect(await themesForLaunch(ctx, "spring", db as never)).toEqual({
      themes: [
        { id: "th_aaaaaaaaaaaa", label: "Small spaces and balconies", count: 3 },
        { id: "th_bbbbbbbbbbbb", label: "Buying at markets", count: 1 },
      ],
      chatsRead: 4,
      at: "2026-11-27T12:00:00.000Z",
      toNext: 7,
    });
    const people = await themePeople(ctx, "spring", "th_aaaaaaaaaaaa", 2, db as never);
    expect(people).toMatchObject({ count: 3, people: [{ signupId: "su4", name: "Sam Okafor" }, { signupId: "su2", name: "Priya Shah" }] });
    expect(people?.people[0]?.personId).toMatch(/^ct_/);
    expect(await themePeople(ctx, "spring", "th_cccccccccccc", 2, db as never)).toBeNull();
    // Another brand never reads this launch's themes.
    expect(await themesForLaunch({ ...ctx, tenantId: "ten_B" }, "spring", db as never)).toBeNull();
  });

  it("the card says how many more summaries the next themes wait for, counting only those made while themes are on", async () => {
    expect(NO_THEMES_YET).toMatchObject({ at: null, toNext: THEMES.EVERY });
    seedLaunch(4, { due: false, newSince: 9 });
    expect(await themesForLaunch(ctx, "spring", db as never)).toMatchObject({ at: null, toNext: 1 });
    seedLaunch(4, { due: true, newSince: 40 });
    expect(await themesForLaunch(ctx, "spring", db as never)).toMatchObject({ toNext: 0 });
  });
});
