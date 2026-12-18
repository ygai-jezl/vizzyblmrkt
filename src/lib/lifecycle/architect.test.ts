import { afterEach, describe, it, expect, vi } from "vitest";
import { NO_USAGE } from "@/lib/agents/gemini";
import type { ConnectionCatalog } from "@/lib/types/productConnection";
import { buildProductOnboardingDraft } from "./templates/productOnboarding";
import { validateLifecycleDraft } from "./graph";
import { JOURNEY_COMPLETED_EVENT } from "@/lib/types/lifecycle";
import { applyOptions, ArchitectOptionsSchema, architectLifecycleDraft, tidyCopy, type ArchitectAfter } from "./architect";

const catalog: ConnectionCatalog = {
  events: [],
  traits: [],
  onboardingSteps: [
    { id: "create_brand", label: "Add your brand", url: "https://app.example.com/brand", order: 0 },
    { id: "run_audit", label: "Run an audit", url: null, order: 1 },
  ],
  facts: [],
  glossary: [{ term: "AI answers", definition: "What assistants say about you." }],
  entityKinds: [],
};
const connection = { name: "Vizzybl", catalog };
const opts = (o: Record<string, unknown> = {}) => ArchitectOptionsSchema.parse(o);

describe("applyOptions", () => {
  it("keeps the 7-day template as is by default", () => {
    const base = buildProductOnboardingDraft(catalog);
    const d = applyOptions(base, opts());
    expect(d.graph).toEqual(base.graph);
    expect(d.settings.sendPolicy.hardStopDays).toBe(12);
  });

  it("stretches the schedule for a longer sequence and trims the pools", () => {
    const d = applyOptions(buildProductOnboardingDraft(catalog), opts({ days: 14, reminders: 2, education: 1 }));
    const wait4 = d.graph.nodes.find((n) => n.id === "wait_4")!.data.wait!;
    expect(wait4.sinceEnrolHours).toBe(328);
    expect(wait4.minHours).toBe(80);
    expect(d.settings.sendPolicy.hardStopDays).toBe(24);
    expect(d.pools.find((p) => p.id === "reminders")!.items.map((i) => i.id)).toEqual(["r1", "r2"]);
    expect(d.pools.find((p) => p.id === "education")!.items.map((i) => i.id)).toEqual(["e1"]);
    expect(validateLifecycleDraft(d, catalog).ok).toBe(true);
  });

  it("applies the send window, sender and category", () => {
    const d = applyOptions(
      buildProductOnboardingDraft(catalog),
      opts({ sendDays: [1, 3, 5], sendTime: "08:30", windowMinutes: 60, sender: { fromName: "Jez", fromEmail: "jez@vizzybl.ai" }, categoryLabel: "Getting started" }),
    );
    expect(d.settings.sendPolicy).toMatchObject({ days: [1, 3, 5], startHour: 8, startMinute: 30, windowMinutes: 60 });
    expect(d.settings.sender).toMatchObject({ fromName: "Jez", fromEmail: "jez@vizzybl.ai" });
    expect(d.settings.category.label).toBe("Getting started");
  });

  it("keeps the window inside the day", () => {
    const d = applyOptions(buildProductOnboardingDraft(catalog), opts({ sendTime: "23:30", windowMinutes: 120 }));
    expect(d.settings.sendPolicy.windowMinutes).toBe(30);
  });
});

describe("tidyCopy", () => {
  it("drops tokens the platform can't fill and restores required blocks", () => {
    const out = tidyCopy("<p>Hi {{user.first_name|there}}, your {{score}} is {{fact.sov}}.</p>", ["block.insight"]);
    expect(out).toContain("{{user.first_name|there}}");
    expect(out).not.toContain("{{score}}");
    expect(out).not.toContain("{{fact.sov}}");
    expect(out).toContain("{{block.insight}}");
  });

  it("keeps the What's new block only while it is on, and keeps one the email already had", () => {
    const written = "<p>Hi!</p>\n{{block.whats_new}}";
    expect(tidyCopy(written, [])).not.toContain("{{block.whats_new}}");
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
    expect(tidyCopy(written, [])).not.toContain("{{block.whats_new}}"); // What's new itself is still off
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    expect(tidyCopy(written, [])).toContain("{{block.whats_new}}");
    vi.unstubAllEnvs();
    expect(tidyCopy("<p>Hi!</p>", ["block.whats_new"])).toContain("{{block.whats_new}}");
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("architectLifecycleDraft", () => {
  it("writes fresh copy for every email, keeping each email's blocks", async () => {
    const prompts: string[] = [];
    const generate = async (prompt: string) => {
      prompts.push(prompt);
      return JSON.stringify({ subject: "Hello {{user.first_name|there}}", previewText: "A quick note", body: "<p>Hi {{user.first_name|there}}!</p>" });
    };
    const r = await architectLifecycleDraft({ connection, usage: NO_USAGE, brief: "Friendly, founder voice", brandVoice: "Plain and warm", generate });
    if ("error" in r) throw new Error(r.detail);
    expect(prompts).toHaveLength(9);
    expect(prompts[0]).toContain("Vizzybl");
    expect(prompts[0]).toContain("<brief>");
    const w = r.draft.pools.find((p) => p.id === "welcome")!.items[0]!;
    expect(w.subject).toBe("Hello {{user.first_name|there}}");
    expect(w.body).toContain("{{block.checklist}}");
    expect(w.body).toContain("{{block.next_step}}");
    const r1 = r.draft.pools.find((p) => p.id === "reminders")!.items[0]!;
    expect(r1.body).toContain("{{block.insight}}");
    expect(r1.personalization).toBe("ai_line"); // structure and settings stay the template's
    expect(r.notes).toEqual([]);
    expect(validateLifecycleDraft(r.draft, catalog).ok).toBe(true);
  });

  it("keeps the template copy where the model fails, and says so", async () => {
    const r = await architectLifecycleDraft({ connection, usage: NO_USAGE, generate: async () => null });
    if ("error" in r) throw new Error(r.detail);
    expect(r.notes).toHaveLength(9);
    expect(r.draft.pools[0]!.items[0]!.subject).toBe("Welcome to {{product.name}}, {{user.first_name|there}}");
  });

  it("builds the sequence that follows another journey: its timing, its window, and copy that knows what was sent", async () => {
    const first = buildProductOnboardingDraft(catalog);
    const after: ArchitectAfter = {
      journeyId: "lcj_first",
      name: "Onboarding",
      settings: { ...first.settings, sendPolicy: { ...first.settings.sendPolicy, days: [1, 2, 3, 4], startHour: 8 } },
      sent: ["W · Welcome", "R1 · Next step"],
    };
    const prompts: string[] = [];
    const generate = async (prompt: string) => {
      prompts.push(prompt);
      return JSON.stringify({ subject: "One more thing", previewText: "", body: "<p>Hi {{user.first_name|there}}</p>" });
    };
    const r = await architectLifecycleDraft({ connection, usage: NO_USAGE, template: "follow_on", after, options: { emails: 3, gapDays: 2 }, brief: "Useful, short", generate });
    if ("error" in r) throw new Error(r.detail);
    expect(r.draft.settings.trigger).toMatchObject({ event: JOURNEY_COMPLETED_EVENT, afterJourneyId: "lcj_first" });
    // The earlier journey's window carries on; the days between emails are the ones asked for.
    expect(r.draft.settings.sendPolicy).toMatchObject({ days: [1, 2, 3, 4], startHour: 8 });
    expect(r.draft.graph.nodes.filter((n) => n.type === "wait").map((n) => n.data.wait)).toEqual(Array(3).fill({ minHours: 40, differentLocalDay: true }));
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain('a follow-on sequence for people who have finished its "Onboarding" emails');
    expect(prompts[0]).toContain("W · Welcome; R1 · Next step");
    expect(prompts[0]).not.toContain("post-signup onboarding journey");
    expect(r.draft.pools[0]!.items[0]!.body).toContain("{{block.insight}}");
    expect(validateLifecycleDraft(r.draft, catalog, { upstream: "ok" }).ok).toBe(true);

    // The onboarding prompt reads as it always has.
    const onboarding: string[] = [];
    await architectLifecycleDraft({ connection, usage: NO_USAGE, generate: async (p) => (onboarding.push(p), null) });
    expect(onboarding[0]).toContain("as part of a short post-signup onboarding journey.");
    // A follow-on needs the journey it follows; an onboarding sequence can simply start after one.
    expect(await architectLifecycleDraft({ connection, usage: NO_USAGE, template: "follow_on", options: { writeCopy: false } })).toMatchObject({ error: "invalid_options" });
    const started = await architectLifecycleDraft({ connection, usage: NO_USAGE, after, options: { writeCopy: false } });
    if ("error" in started) throw new Error(started.detail);
    expect(started.draft.settings.trigger.afterJourneyId).toBe("lcj_first");
    expect(started.draft.pools.map((p) => p.id)).toContain("welcome");
  });

  it("can skip the copy entirely, and rejects bad options", async () => {
    let called = false;
    const r = await architectLifecycleDraft({ connection, usage: NO_USAGE, options: { writeCopy: false }, generate: async () => ((called = true), null) });
    expect(called).toBe(false);
    expect("draft" in r).toBe(true);
    expect(await architectLifecycleDraft({ connection, usage: NO_USAGE, options: { days: 40 } })).toMatchObject({ error: "invalid_options" });
  });
});
