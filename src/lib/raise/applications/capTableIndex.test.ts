import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { authorRaiseApplication } from "@/lib/canvas/kinds/raiseApplication";
import type { CapOffer } from "@/lib/raise/capTable/applications";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { applicationCreate, applicationSave } from "./api";
import { sweepBrand } from "@/lib/search/sweep";
import type { SearchStore } from "@/lib/search/types";
import { applicationStub, applicationVersion, latestWins } from "./search";
import { readApplication } from "./store";
import { capHeldIndexed, type RaiseApplication } from "./types";

// Brand search with a held answer, through the real indexer into an in-memory index: when a save
// holds words that were indexed, the old entry goes before the question only is embedded, so an
// embedding that fails never leaves the words behind. Every brand, figure and tool name is made up.

const searchIndex = vi.hoisted(() => ({ index: null as null | MemorySearchIndex }));
vi.mock("@/lib/tenant/searchIndex", () => ({ searchStoreFor: (ctx: { tenantId: string }) => searchIndex.index!.storeFor(ctx) }));
const embedding = vi.hoisted(() => ({ fails: false, calls: 0, gate: null as null | Promise<void> }));
vi.mock("@/lib/agents/embeddings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/embeddings")>()),
  embedForSearch: async (items: Array<{ content: string }>) => {
    embedding.calls += 1;
    // A gate holds the next embedding back until it opens, as a slow one would.
    const gate = embedding.gate;
    embedding.gate = null;
    if (gate) await gate;
    if (embedding.fails) throw new Error("embedding failed");
    return items.map(() => [1, 0, 0]);
  },
}));
vi.mock("@/lib/plans/brandAccess", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/plans/brandAccess")>()), brandCanUse: async () => true }));

const NOW = new Date("2026-12-12T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const READ: CapOffer = {
  state: "read",
  connector: "Ledgerly",
  figures: ["Cash raised in the priced round of 1 May 2023: $1,500,000 (from Ledgerly, as of 25 Nov)"],
  values: [{ meaning: "capCashRaised", connector: "Ledgerly", connectionId: "dcn_cartaaaaaaaaaaaaaaa", money: true, currency: "USD", value: 1_500_000 }],
  shown: ["$1,500,000"],
  holds: [1_500_000],
  whole: true,
};
const MONEY = "We raised $1,500,000 in our seed round.";

let db: FakeFirestore;
let offer: CapOffer;
const yes = async () => true;
const no = async () => false;
const deps = () => ({ db, now: () => NOW, granted: yes, limited: no, figures: async () => [], capTable: async () => offer });

/** Every word brand search holds for the brand, once the background index has finished. */
async function indexed(calls: number): Promise<string> {
  await vi.waitFor(() => expect(embedding.calls).toBe(calls));
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  return [...(searchIndex.index!.chunks.get(ACME.tenantId)?.values() ?? [])].map((c) => c.text).join("\n");
}

async function make(): Promise<string> {
  const r = await applicationCreate(ACME, { name: "Spring accelerator", paste: "1. How much have you raised to date?" }, deps());
  return (r.body as { id: string }).id;
}
async function personSaves(id: string, answer: string) {
  const app = (await readApplication(ACME, id, { db }))!;
  return applicationSave(ACME, id, { baseVersion: app.version, questions: [{ id: app.questions[0]!.id, q: app.questions[0]!.q, answer }] }, deps());
}
async function vizzySaves(id: string, answer: string) {
  const app = (await readApplication(ACME, id, { db }))!;
  return authorRaiseApplication(
    {
      ctx: ACME,
      input: { kind: "raise_application", scope: { applicationId: id }, mode: "answer", baseVersion: app.version, answers: [{ questionId: app.questions[0]!.id, answer }] },
      brief: "",
      made: { unstamped: "loops_off" } as never,
    } as never,
    deps() as never,
  );
}

beforeEach(() => {
  db = new FakeFirestore();
  searchIndex.index = new MemorySearchIndex();
  embedding.fails = false;
  embedding.calls = 0;
  embedding.gate = null;
  offer = null;
  for (const k of ["RAISE_KIT_ENABLED", "VIZZY_RAISE_ENABLED", "RAISE_APPLICATIONS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_CARTA_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_MCP_OAUTH_ENABLED", "RAISE_CAP_TABLE_ENABLED", "SEARCH_INDEX_ENABLED"]) {
    vi.stubEnv(k, "true");
  }
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-canvas-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("brand search when a save holds words it had indexed", () => {
  for (const who of ["a person's save", "Vizzy's save"] as const) {
    it(`drops the old entry first on ${who}, so an embedding that fails leaves none of the words`, async () => {
      const id = await make();
      expect(await indexed(1)).toContain("How much have you raised to date?");
      // Saved with no cap table: not held, so brand search has the words.
      await (who === "a person's save" ? personSaves(id, MONEY) : vizzySaves(id, MONEY));
      expect(await indexed(2)).toContain("$1,500,000");
      // The same words, read whole: held now, and the embedding fails.
      offer = READ;
      embedding.fails = true;
      await (who === "a person's save" ? personSaves(id, MONEY) : vizzySaves(id, MONEY));
      expect((await readApplication(ACME, id, { db }))!.questions[0]!.capHeld).toBe(true);
      expect(await indexed(3)).not.toContain("1,500,000");
      // The next save that embeds indexes the question only.
      embedding.fails = false;
      await personSaves(id, `${MONEY} Thank you.`);
      const words = await indexed(4);
      expect(words).toContain("How much have you raised to date?");
      expect(words).not.toContain("1,500,000");
    });

    // Round 8 M1 (editedheld): words changed and held, the question's old words are dropped first too.
    it(`drops the old entry first on ${who} that changes an answer's words and holds them`, async () => {
      const id = await make();
      await indexed(1);
      await (who === "a person's save" ? personSaves(id, MONEY) : vizzySaves(id, MONEY));
      expect(await indexed(2)).toContain("$1,500,000");
      offer = READ;
      embedding.fails = true;
      await (who === "a person's save" ? personSaves(id, `${MONEY} Thank you.`) : vizzySaves(id, `${MONEY} Thank you.`));
      expect((await readApplication(ACME, id, { db }))!.questions[0]!.capHeld).toBe(true);
      expect(await indexed(3)).not.toContain("1,500,000");
    });
  }

  // Round 9 R9-6 (recreated9): a question removed and added again gets a new id; its words, edited and held, go first too.
  it("drops the old entry first on a save that adds a question again under a new id and holds its words", async () => {
    const id = await make();
    await indexed(1);
    await personSaves(id, MONEY);
    expect(await indexed(2)).toContain("$1,500,000");
    offer = READ;
    embedding.fails = true;
    const app = (await readApplication(ACME, id, { db }))!;
    await applicationSave(ACME, id, { baseVersion: app.version, questions: [{ q: app.questions[0]!.q, answer: `${MONEY} Thanks.` }] }, deps());
    const now = (await readApplication(ACME, id, { db }))!.questions[0]!;
    expect(now.id).not.toBe(app.questions[0]!.id);
    expect(now.capHeld).toBe(true);
    expect(await indexed(3)).not.toContain("1,500,000");
  });

  it("keeps the entry while the save holds nothing it had indexed", async () => {
    const id = await make();
    await indexed(1);
    // Held as it is first saved: the question only, as indexed already, so nothing is embedded.
    offer = READ;
    await personSaves(id, MONEY);
    expect(await indexed(1)).toBe("How much have you raised to date?");
    // An embedding that fails on a save that holds no words it had indexed leaves the entry as it was.
    embedding.fails = true;
    await personSaves(id, "We serve 40 clinics.");
    expect((await readApplication(ACME, id, { db }))!.questions[0]!.capHeld).toBeUndefined();
    expect(await indexed(2)).toBe("How much have you raised to date?");
  });

  // Round 7 correctness search timing: latest wins. An earlier save's write that finishes after a later
  // save held its words is skipped, so the held words never come back into brand search.
  it("skips an earlier save's write that lands after a later save held its words", async () => {
    const id = await make();
    await indexed(1);
    let open = () => {};
    embedding.gate = new Promise<void>((r) => (open = r));
    // Saved with no cap table: not held, and its embedding is slow.
    await personSaves(id, MONEY);
    await vi.waitFor(() => expect(embedding.calls).toBe(2));
    // The same words, read whole: held, the old entry dropped, and the question indexed.
    offer = READ;
    await personSaves(id, MONEY);
    expect(await indexed(3)).toBe("How much have you raised to date?");
    // The slow write lands last, for an older version: skipped.
    open();
    for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0));
    expect([...(searchIndex.index!.chunks.get(ACME.tenantId)?.values() ?? [])].map((c) => c.text).join("\n")).toBe("How much have you raised to date?");
    const manifest = [...(searchIndex.index!.manifests.get(ACME.tenantId)?.values() ?? [])][0];
    expect(manifest?.version).toBe(applicationVersion((await readApplication(ACME, id, { db }))!));
  });

  // Round 7 security failed removal: a removal that fails is tried once more; when it fails again and the
  // embedding fails too, the entry keeps the old version, so the scheduled check indexes it again.
  it("tries a failed removal again, and leaves a double failure to the scheduled check", async () => {
    const id = await make();
    await personSaves(id, MONEY);
    expect(await indexed(2)).toContain("$1,500,000");
    const real = searchIndex.index!.storeFor.bind(searchIndex.index!);
    let removals = 0;
    const spy = vi.spyOn(searchIndex.index!, "storeFor").mockImplementation((c) => ({
      ...real(c),
      removeSource: async () => {
        removals += 1;
        throw new Error("index down");
      },
    }));
    offer = READ;
    embedding.fails = true;
    await personSaves(id, MONEY);
    const saved = (await readApplication(ACME, id, { db }))!;
    expect(saved.questions[0]!.capHeld).toBe(true);
    expect(removals).toBe(2);
    // Both failed: the words are still there, under the version before, which never matches this one.
    expect(await indexed(3)).toContain("$1,500,000");
    const manifest = [...(searchIndex.index!.manifests.get(ACME.tenantId)?.values() ?? [])][0]!;
    expect(manifest.version).not.toBe(applicationStub(saved).version);
    // The scheduled check sees the versions differ and indexes the question only.
    spy.mockRestore();
    embedding.fails = false;
    const read = async () => ({ stubs: [applicationStub(saved)], complete: new Set(["raise_application"]), failed: new Set() });
    await sweepBrand(ACME, { kinds: new Set(["raise_application"] as const) }, { read: read as never });
    expect(await indexed(4)).toBe("How much have you raised to date?");
  });

  it("writes only for the latest version, never one that shows a held answer or name, and never when it can't tell", async () => {
    const writes: string[] = [];
    const store = {
      putSource: async () => void writes.push("putSource"),
      putManifest: async () => void writes.push("putManifest"),
      stampManifest: async () => void writes.push("stampManifest"),
      removeSource: async () => void writes.push("removeSource"),
    } as unknown as SearchStore;
    const app = (version: number, answer: string, capHeld?: true, name = "Spring accelerator", capNameHeld?: true) =>
      ({ id: "rap_abcdefghijkl", name, version, questions: [{ id: "aq_aaaaaaaa", q: "How much?", answer, ...(capHeld ? { capHeld } : {}) }], ...(capNameHeld ? { capNameHeld } : {}) }) as unknown as RaiseApplication;
    const write = async (built: RaiseApplication, now: RaiseApplication | null | Error) => {
      writes.length = 0;
      const s = latestWins(store, built, async () => {
        if (now instanceof Error) throw now;
        return now;
      });
      await s.putSource({} as never, [], 0);
      await s.putManifest({} as never);
      await s.stampManifest("k", { version: "v" });
      await s.removeSource("k");
      return [...writes];
    };
    const ALL = ["putSource", "putManifest", "stampManifest", "removeSource"];
    // The latest version, nothing held: written.
    expect(await write(app(2, MONEY), app(2, MONEY))).toEqual(ALL);
    // A newer save is stored: skipped (a removal still goes through).
    expect(await write(app(2, MONEY), app(3, MONEY))).toEqual(["removeSource"]);
    // The stored application holds these words, here or moved to another question: skipped.
    expect(await write(app(2, MONEY), app(2, MONEY, true))).toEqual(["removeSource"]);
    // The stored name is held and this write would show it: skipped.
    expect(await write(app(2, "We help.", undefined, "Seed $1,500,000"), app(2, "We help.", undefined, "Seed $1,500,000", true))).toEqual(["removeSource"]);
    // Gone, or it can't be read: skipped, and the scheduled check indexes it.
    expect(await write(app(2, MONEY), null)).toEqual(["removeSource"]);
    expect(await write(app(2, MONEY), new Error("down"))).toEqual(["removeSource"]);
    // A held answer's own words are never in its write: the question only, so it writes.
    expect(await write(app(2, MONEY, true), app(2, MONEY, true))).toEqual(ALL);
  });

  it("says a save held indexed words when it holds anything new and the copy before had an answer in search", () => {
    const open = { id: "q1", answer: MONEY };
    const held = { id: "q1", answer: MONEY, capHeld: true as const };
    expect(capHeldIndexed([open], [held])).toBe(true);
    // Moved to another question, the same words.
    expect(capHeldIndexed([open, { id: "q2", answer: "TBD" }], [{ id: "q1", answer: "TBD" }, { ...held, id: "q2" }])).toBe(true);
    expect(capHeldIndexed([held], [held])).toBe(false);
    // Round 8 M1: edited and held, the question's old words may be in search: drop them first.
    expect(capHeldIndexed([open], [{ id: "q1", answer: `${MONEY} Thank you.`, capHeld: true }])).toBe(true);
    // Round 9: another question's new words, held, while the copy before had words in search: drop them first.
    expect(capHeldIndexed([open], [open, { id: "q2", answer: `${MONEY} Thank you.`, capHeld: true }])).toBe(true);
    // Round 9: a question removed and added again with a new id, lightly edited and now held.
    expect(capHeldIndexed([open], [{ id: "q9", answer: `${MONEY} Thanks.`, capHeld: true }])).toBe(true);
    // Words held before and still held are nothing new, whatever else search has.
    expect(capHeldIndexed([open, { ...held, id: "q2" }], [open, { ...held, id: "q2" }])).toBe(false);
    // Every answer before was held, so search had none of their words.
    expect(capHeldIndexed([held], [held, { id: "q2", answer: `${MONEY} Thank you.`, capHeld: true }])).toBe(false);
    // A question with no words before had none in search.
    expect(capHeldIndexed([{ id: "q1", answer: "" }], [{ id: "q1", answer: MONEY, capHeld: true }])).toBe(false);
    expect(capHeldIndexed([open], [open])).toBe(false);
  });
});
