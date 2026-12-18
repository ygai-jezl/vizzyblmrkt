import { describe, expect, it, vi } from "vitest";
import type { AiUsage } from "@/lib/agents/gemini";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ANALYSE_THINKING, analysePulls, isBacked, saysOff, verdictsFromAnswer } from "./analyse";
import { candidateBlock, candidatesFrom, MAX_CANDIDATES, SORT_BATCH, type Candidate } from "./candidates";
import { presortFiles, presortPull } from "./presort";
import { WHATS_NEW_EXAMPLES } from "./testing/examples";
import { knownNames, latestMap, vocabularyOf, vocabularyText } from "./vocabulary";

const usage: AiUsage = { check: async () => null, recordModel: async () => undefined, recordSearches: async () => undefined, recordImages: async () => undefined };
const pulls = WHATS_NEW_EXAMPLES.map((e) => e.pull);
const byCode = WHATS_NEW_EXAMPLES.filter((e) => presortPull(e.pull, null) ?? presortFiles(e.pull.files));
const forModel = WHATS_NEW_EXAMPLES.filter((e) => !byCode.includes(e));
const cands = candidatesFrom(
  forModel.map((e) => e.pull),
  ["example.com"],
);
const refOf = (title: string) => cands.find((c) => c.title.startsWith(title))!.ref;
const VOCAB = vocabularyOf(
  {
    name: "Acme Reports",
    catalog: {
      events: [],
      traits: [],
      facts: [],
      entityKinds: [],
      onboardingSteps: [
        { id: "invite", label: "Invite a teammate", order: 2 },
        { id: "first_report", label: "Run your first <report>", order: 1 },
      ],
      glossary: [{ term: "Workspace", definition: "Where a team's reports live." }],
    },
  },
  {
    map: {
      version: 1,
      summary: "A reporting app.",
      onboardingSteps: [
        {
          id: "first_report",
          label: "Run your first report",
          completion: "",
          detection: "reconcile",
          confidence: "high",
          evidence: [
            { path: "src/app/reports/new/page.tsx", excerpt: "x", verified: true, kind: "source" },
            { path: "src/app/reports/new/page.test.tsx", excerpt: "x", verified: true, kind: "test" },
          ],
        },
      ],
      events: [],
      traits: [],
      facts: [],
      glossary: [],
      hooks: [],
      entityKinds: [],
      warnings: [],
    },
  },
);

/** The answer a careful sorter gives for the examples the pre-sort leaves. */
function idealAnswer(): unknown {
  const kinds: Record<string, [string, string]> = {
    "feat(reports): CSV export": ["feature", "You can now download any report as a CSV file"],
    "Update stuff": ["unclear", ""],
    "Small tweak": ["feature", "Adds a date range picker to the Activity page"],
    "Split the billing service": ["internal", "No behaviour change."],
    "perf: cache dashboard totals": ["improvement", "so it opens much faster for big accounts"],
    "fix: password reset links": ["fix", "Reset links now last 24 hours"],
    "feat(teams): invite teammates (1 of 3)": ["feature", "First part of team invites"],
    "feat(teams): invite teammates (2 of 3)": ["feature", "where an admin types an email to invite a teammate"],
    "feat(teams): invite teammates (3 of 3)": ["feature", "Admins can now invite teammates by email"],
    "feat: AI summaries": ["feature", "Adds a Summary card to reports"],
  };
  return {
    pulls: Object.entries(kinds).map(([t, [kind, backing]]) => ({ ref: refOf(t), kind, off: false, why: "Plain reason.", backing })),
    groups: [{ refs: ["feat(teams): invite teammates (1 of 3)", "feat(teams): invite teammates (2 of 3)", "feat(teams): invite teammates (3 of 3)"].map(refOf) }],
  };
}

describe("the pull requests the model is sent", () => {
  it("names each by a ref, cleaned, with its release note and file names, and no angle brackets", () => {
    const all = candidatesFrom(pulls, ["example.com"]);
    expect(all.map((c) => c.ref).slice(0, 3)).toEqual(["P1", "P2", "P3"]);
    expect(all[0]).toMatchObject({ title: "feat(reports): CSV export", releaseNote: "You can now download any report as a CSV file from the Reports page.", labels: ["enhancement"] });
    expect(all[0]!.body).not.toMatch(/sam@example\.com|Co-authored-by|Tests added/);
    expect(all[2]!.body).not.toContain("@lee-example");
    for (const c of all) expect(candidateBlock(c)).not.toMatch(/[<>]/);
    expect(candidateBlock(all[0]!)).toContain("Files changed (3): src/app/reports/[id]/export/route.ts");
  });

  it("sends at most MAX_CANDIDATES", () => {
    const many = Array.from({ length: MAX_CANDIDATES + 5 }, () => pulls[0]!);
    expect(candidatesFrom(many, [])).toHaveLength(MAX_CANDIDATES);
  });

  it("leaves the CI and dependency examples to the pre-sort, and the rest to the model", () => {
    expect(byCode.map((e) => e.expect.by)).toEqual(["code", "code"]);
    expect(forModel.every((e) => e.expect.by === "ai")).toBe(true);
  });
});

describe("the product's own words", () => {
  it("keeps steps in order, terms and the map's source paths, with no angle brackets", () => {
    expect(VOCAB.steps).toEqual(["Run your first report", "Invite a teammate"]);
    expect(VOCAB.mapSteps).toEqual([{ label: "Run your first report", paths: ["src/app/reports/new/page.tsx"] }]);
    const text = vocabularyText(VOCAB);
    expect(text).toContain("Workspace: Where a team's reports live.");
    expect(text).not.toMatch(/[<>]/);
    expect(knownNames(VOCAB)).toEqual(["Acme Reports", "Run your first report", "Invite a teammate", "Workspace"]);
  });

  it("reads the newest finished map for the product, never a Base44 proposal, and none of another product's", async () => {
    const db = new FakeFirestore();
    const ctx: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", email: "admin@example.com", role: "admin", userId: "usr_a" };
    const map = (summary: string) => ({ version: 1, summary, onboardingSteps: [], events: [], traits: [], facts: [], glossary: [], hooks: [], entityKinds: [], warnings: [] });
    db.seed("repo_analyses", "ra_1", { tenantId: "ten_A", connectionId: "pcn_1", status: "done", createdAt: "2026-12-01T00:00:00Z", map: map("old"), repos: [] });
    db.seed("repo_analyses", "ra_2", { tenantId: "ten_A", connectionId: "pcn_1", status: "done", createdAt: "2026-12-10T00:00:00Z", map: map("new"), repos: [] });
    db.seed("repo_analyses", "ra_3", { tenantId: "ten_A", connectionId: "pcn_1", status: "running", createdAt: "2026-12-12T00:00:00Z", map: null, repos: [] });
    db.seed("repo_analyses", "ra_4", { tenantId: "ten_A", connectionId: "pcn_2", status: "done", createdAt: "2026-12-15T00:00:00Z", map: map("other"), repos: [] });
    db.seed("repo_analyses", "ra_5", { tenantId: "ten_B", connectionId: "pcn_1", status: "done", createdAt: "2026-12-16T00:00:00Z", map: map("another brand"), repos: [] });
    // A map Base44's AI proposed is only for the person reviewing it on Learn from repo.
    db.seed("repo_analyses", "ra_6", { tenantId: "ten_A", connectionId: "pcn_1", source: "base44", status: "done", createdAt: "2026-12-17T00:00:00Z", map: map("proposed"), repos: [] });
    expect((await latestMap(ctx, "pcn_1", { db }))?.map?.summary).toBe("new");
    expect(await latestMap(ctx, "pcn_9", { db })).toBeNull();
  });
});

describe("holding the sorter to what the pull requests say", () => {
  it("matches the examples with a careful answer, grouping the three invite pull requests", () => {
    const a = verdictsFromAnswer(idealAnswer(), cands);
    expect(a.sorted).toBe(true);
    for (const e of forModel) {
      const ref = cands.find((c) => c.number === e.pull.number)!.ref;
      expect(a.verdicts[ref]?.kind, e.pull.title).toBe(e.expect.kind);
      expect(a.verdicts[ref]?.off, e.pull.title).toBe(e.expect.off ?? false);
    }
    expect(a.groups).toHaveLength(1);
    expect(a.groups[0]!.map((r) => cands.find((c) => c.ref === r)!.title.slice(0, 30))).toEqual(
      forModel.filter((e) => e.expect.group === "invites").map((e) => e.pull.title.slice(0, 30)),
    );
  });

  it("makes a verdict unclear when its backing words aren't in that pull request", () => {
    const thin = refOf("Update stuff");
    const a = verdictsFromAnswer({ pulls: [{ ref: thin, kind: "feature", off: false, why: "A new dashboard.", backing: "Adds a brand new dashboard" }], groups: [] }, cands);
    expect(a.verdicts[thin]).toMatchObject({ kind: "unclear", reason: "unbacked", evidence: "" });
    // Words from another pull request don't back this one.
    const b = verdictsFromAnswer({ pulls: [{ ref: thin, kind: "feature", off: false, why: "", backing: "Adds a date range picker" }], groups: [] }, cands);
    expect(b.verdicts[thin]?.kind).toBe("unclear");
    // A file name backs it, punctuation aside.
    expect(isBacked("src/components/Dashboard.tsx", cands.find((c) => c.ref === thin)!)).toBe(true);
    expect(isBacked("components dashboard", cands.find((c) => c.ref === thin)!)).toBe(true);
    expect(isBacked("ab", cands.find((c) => c.ref === thin)!)).toBe(false);
  });

  it("drops a ref it wasn't sent, keeps the first answer for a ref, and makes a missing one unclear", () => {
    const csv = refOf("feat(reports): CSV export");
    const a = verdictsFromAnswer(
      {
        pulls: [
          { ref: "P99", kind: "feature", off: false, why: "", backing: "x" },
          { ref: csv, kind: "feature", off: false, why: "First.", backing: "CSV export" },
          { ref: csv, kind: "internal", off: false, why: "Second.", backing: "CSV export" },
          { ref: refOf("Small tweak"), kind: "launch", off: false, why: "", backing: "Small tweak" },
        ],
        groups: [{ refs: ["P99", csv] }, { refs: [csv, refOf("Small tweak"), refOf("perf: cache")] }, { refs: [csv, refOf("fix: password")] }],
      },
      cands,
    );
    expect(a.verdicts.P99).toBeUndefined();
    expect(a.verdicts[csv]).toMatchObject({ kind: "feature", why: "First.", evidence: "CSV export" });
    expect(a.verdicts[refOf("Small tweak")]?.kind).toBe("unclear");
    expect(a.verdicts[refOf("perf: cache")]).toMatchObject({ kind: "unclear", reason: "no_answer" });
    // A group of one known ref is dropped; a ref already grouped isn't grouped again.
    expect(a.groups).toEqual([[csv, refOf("Small tweak"), refOf("perf: cache")]]);
  });

  it("marks a pull request off when it says it ships turned off, whatever the model says", () => {
    const beta = refOf("feat: AI summaries");
    expect(saysOff(cands.find((c) => c.ref === beta)!)).toBe(true);
    expect(saysOff(cands.find((c) => c.ref === refOf("Small tweak"))!)).toBe(false);
    const a = verdictsFromAnswer({ pulls: [{ ref: beta, kind: "feature", off: false, why: "", backing: "Adds a Summary card to reports" }], groups: [] }, cands);
    expect(a.verdicts[beta]?.off).toBe(true);
    const plain: Candidate = { ...cands[0]!, ref: "P1", body: "Not yet turned on for anyone.", releaseNote: null };
    expect(saysOff(plain)).toBe(true);
  });
});

describe("analysePulls", () => {
  it("sends the product's words and the fenced pull requests, under the What's new usage", async () => {
    const generate = vi.fn(async () => JSON.stringify(idealAnswer()));
    const a = await analysePulls(cands, VOCAB, { usage, generate });
    expect(a.sorted).toBe(true);
    const [prompt, opts] = generate.mock.calls[0] as unknown as [string, { usage: AiUsage; temperature: number; thinkingBudget: number }];
    expect(opts.thinkingBudget).toBe(ANALYSE_THINKING);
    expect(prompt).toContain('merged into "Acme Reports"');
    expect(prompt).toContain("<pulls>\nP1 (acme-example/app)");
    expect(prompt).toContain("Its onboarding steps: Run your first report; Invite a teammate");
    expect(opts.usage).toBe(usage);
  });

  it("leaves every pull request unclear, and says it couldn't sort, when the model fails", async () => {
    for (const generate of [vi.fn(async () => null), vi.fn(async () => "not json"), vi.fn(async () => Promise.reject(new Error("deadline")))]) {
      const a = await analysePulls(cands, VOCAB, { usage, generate });
      expect(a.sorted).toBe(false);
      expect(Object.values(a.verdicts).every((v) => v.kind === "unclear" && v.reason === "ai_unavailable")).toBe(true);
      expect(Object.keys(a.verdicts)).toHaveLength(cands.length);
    }
  });

  it("sorts a busy week SORT_BATCH to a call, side by side, and keeps what each call sorted", async () => {
    const base = cands[0]!;
    const many: Candidate[] = Array.from({ length: SORT_BATCH * 2 + 20 }, (_, i) => ({ ...base, ref: `P${i + 1}`, number: 1000 + i }));
    const generate = vi.fn(async (prompt: string) => {
      const refs = [...prompt.matchAll(/^(P\d+) \(acme-example\/app\)$/gm)].map((m) => m[1]!);
      // The second call fails: only its pull requests are left unclear.
      if (refs.includes(`P${SORT_BATCH + 1}`)) return null;
      return JSON.stringify({ pulls: refs.map((ref) => ({ ref, kind: "feature", off: false, why: "New.", backing: "CSV export" })), groups: [{ refs: refs.slice(0, 2) }] });
    });
    const a = await analysePulls(many, VOCAB, { usage, generate });
    expect(generate).toHaveBeenCalledTimes(3);
    const sizes = generate.mock.calls.map(([prompt]) => ((prompt as string).match(/^P\d+ \(acme-example\/app\)$/gm) ?? []).length);
    expect(sizes).toEqual([SORT_BATCH, SORT_BATCH, 20]);
    expect(Object.keys(a.verdicts)).toHaveLength(many.length);
    expect(a.verdicts.P1).toMatchObject({ kind: "feature", evidence: "CSV export" });
    expect(a.verdicts[`P${SORT_BATCH + 1}`]).toMatchObject({ kind: "unclear", reason: "ai_unavailable" });
    expect(a.verdicts[`P${SORT_BATCH * 2 + 1}`]).toMatchObject({ kind: "feature" });
    expect(a.groups).toEqual([["P1", "P2"], [`P${SORT_BATCH * 2 + 1}`, `P${SORT_BATCH * 2 + 2}`]]);
    expect(a.sorted).toBe(false);
  });

  it("calls nothing when there is nothing to sort", async () => {
    const generate = vi.fn();
    expect(await analysePulls([], VOCAB, { usage, generate })).toEqual({ verdicts: {}, groups: [], sorted: true });
    expect(generate).not.toHaveBeenCalled();
  });
});
