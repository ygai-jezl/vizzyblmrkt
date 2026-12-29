import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, getTenantById: vi.fn(async () => null) };
});
// Only the writer of its own reaches the model: every other test here hands in `write`.
const model = vi.hoisted(() => ({ generateText: vi.fn(async (_prompt: string) => '{"variants":[{"subject":"You are in","body":"<p>Hi</p>"}]}') }));
vi.mock("@/lib/agents/gemini", async (orig) => ({ ...(await orig<typeof import("@/lib/agents/gemini")>()), generateText: model.generateText }));

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { ctx, seedConnection, seedLaunch, seedSignup } from "@/lib/invites/testing/fixtures";
import { INVITE_LOCK_TEXT_FOR_VIZZY } from "@/lib/invites/lockText";
import { learnedFor } from "@/lib/loops/read";
import { brandMapDocId } from "@/lib/types/brandMap";
import { authorInviteWaveDraft } from "./inviteWave";

/** The canvas route's stamp with LOOPS_ENABLED off (learning loops step 5). */
const LOOPS_OFF = { unstamped: "loops_off" } as const;

const write = vi.fn(async (_args: object) => ({ subject: "You're in", body: "Hi {{first_name}}, Fernlight is ready for you." }));

beforeEach(() => {
  __resetRateLimitState();
  vi.stubEnv("INVITES_ENABLED", "true");
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://yougrow.test");
  write.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

function world(withProduct = true) {
  const db = new FakeFirestore();
  seedLaunch(db);
  seedSignup(db, "s1");
  seedSignup(db, "s2");
  if (withProduct) seedConnection(db);
  return db;
}
const author = (db: FakeFirestore, input: Record<string, unknown>, brief = "Keep it short") =>
  authorInviteWaveDraft({ ctx, input, made: LOOPS_OFF, brief }, { db, write });

describe("invite_wave canvas kind", () => {
  it("is unavailable while invites are off, and says why a locked launch can't be invited", async () => {
    vi.stubEnv("INVITES_ENABLED", "false");
    expect(await author(world(), { scope: { campaignId: "beta" } })).toMatchObject({ ok: false, status: 503 });
    vi.stubEnv("INVITES_ENABLED", "true");
    expect(await author(world(false), { scope: { campaignId: "beta" } })).toMatchObject({
      ok: false,
      status: 409,
      error: "invites_locked",
      issues: ["Connect your product first."],
    });
    expect(await author(world(), { scope: { campaignId: "nope" } })).toMatchObject({ ok: false, status: 404 });
  });

  it("gives Vizzy a lock reason that reads right whatever the app calls a launch", async () => {
    const db = world();
    seedLaunch(db, { archivedAt: "2026-11-20T09:00:00.000Z" });
    expect(await author(db, { scope: { campaignId: "beta" } })).toMatchObject({
      ok: false,
      status: 409,
      error: "invites_locked",
      issues: ["This waitlist is archived. Restore it on its Settings tab first."],
    });
    // No reason Vizzy relays says launch, or idea, on its own.
    for (const text of Object.values(INVITE_LOCK_TEXT_FOR_VIZZY)) expect(text).not.toMatch(/\b(launch|idea)/i);
  });

  it("drafts a wave (never sends) with on-brand copy that always carries the link", async () => {
    const db = world();
    const r = await author(db, { scope: { campaignId: "beta" }, expiresInDays: 14 });
    expect(r).toMatchObject({ ok: true, status: "draft", card: { kind: "invite_wave", stats: [{ label: "people", value: 2 }, { label: "link days", value: 14 }] } });
    if (!r.ok) throw new Error("expected a draft");
    expect(r.url).toBe(`/admin/launches/beta/invites?wave=${r.id}`);
    const wave = db.raw("invite_waves", r.id)!;
    expect(wave).toMatchObject({ status: "draft", authoredBy: "agent", subject: "You're in" });
    expect(String(wave.body)).toContain("{{invite_link}}");
    expect(db.dump("invites")).toHaveLength(0);
    expect(db.dump("email_jobs")).toHaveLength(0);
  });

  it("tells the writer who the launch is for: the people on the brand map until a person picks", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    const db = world();
    db.seed("brand_maps", brandMapDocId("ten_A"), { tenantId: "ten_A", rev: 1, names: [{ id: "n_owners01", name: "Dog owners", kind: "audience" }] });
    await author(db, { scope: { campaignId: "beta" } });
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ audience: { from: "brand_map", words: ["Dog owners"] } }));
    seedLaunch(db, { strategy: { campaignGoal: "PRE_LAUNCH_WAITLIST", targetCount: 0, targetAudience: "GENERAL_CONSUMERS" } });
    await author(db, { scope: { campaignId: "beta" } });
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ audience: { from: "idea", words: ["the general public"] } }));
    // The writer it has of its own puts them in the prompt.
    const r = await authorInviteWaveDraft({ ctx, input: { scope: { campaignId: "beta" } }, made: LOOPS_OFF, brief: "" }, { db });
    expect(r).toMatchObject({ ok: true });
    expect(model.generateText).toHaveBeenCalledOnce();
    expect(model.generateText.mock.calls[0]![0]).toContain("\nTarget audience: the general public\n");
  });

  it("falls back to the default invite copy, and edits an existing draft in place", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { stamp } = await learnedFor(ctx, "canvas.invite_wave", { by: "vizzy" });
    const stamped = (input: Record<string, unknown>) => authorInviteWaveDraft({ ctx, input, made: stamp, brief: "Keep it short" }, { db, write });
    const db = world();
    write.mockResolvedValueOnce(null as never);
    const first = await stamped({ scope: { campaignId: "beta" } });
    if (!first.ok) throw new Error("expected a draft");
    expect(db.raw("invite_waves", first.id)?.subject).toContain("{{product_name}}");
    const edited = await stamped({ scope: { campaignId: "beta", waveId: first.id }, size: 1, subject: "Doors open", body: "Come in" });
    // Made counted once, when the wave was drafted; Vizzy's new words on it are a rewrite (decision 20).
    expect(first).toMatchObject({ saved: "created" });
    expect(edited).toMatchObject({ ok: true, id: first.id, saved: "rewritten" });
    expect(db.raw("invite_waves", first.id)).toMatchObject({ subject: "Doors open", size: 1 });
    expect(await stamped({ scope: { campaignId: "beta", waveId: "wav_missing" } })).toMatchObject({ ok: false, status: 404 });
  });

  it("counts Vizzy's first words on a wave that keeps no stamp of its own as a new draft", async () => {
    const db = world();
    const first = await author(db, { scope: { campaignId: "beta" } });
    if (!first.ok) throw new Error("expected a draft");
    // Drafted with LOOPS_ENABLED off, so the wave keeps no stamp and nothing counted it made.
    expect(db.raw("invite_waves", first.id)).not.toHaveProperty("made");
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { stamp } = await learnedFor(ctx, "canvas.invite_wave", { by: "vizzy" });
    const again = await authorInviteWaveDraft({ ctx, input: { scope: { campaignId: "beta", waveId: first.id }, subject: "Doors open", body: "Come in" }, made: stamp, brief: "" }, { db, write });
    expect(again).toMatchObject({ ok: true, id: first.id, saved: "created" });
    expect(db.raw("invite_waves", first.id)).toMatchObject({ made: { kind: "canvas.invite_wave", by: "vizzy" } });
  });
});
