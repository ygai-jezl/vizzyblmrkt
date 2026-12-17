import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { authorRaiseApplication } from "@/lib/canvas/kinds/raiseApplication";
import type { CapOffer } from "@/lib/raise/capTable/applications";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { applicationCreate, applicationSave } from "./api";
import { readApplication } from "./store";
import { capHeldIndexed } from "./types";

// Brand search with a held answer, through the real indexer into an in-memory index: when a save
// holds words that were indexed, the old entry goes before the question only is embedded, so an
// embedding that fails never leaves the words behind. Every brand, figure and tool name is made up.

const searchIndex = vi.hoisted(() => ({ index: null as null | MemorySearchIndex }));
vi.mock("@/lib/tenant/searchIndex", () => ({ searchStoreFor: (ctx: { tenantId: string }) => searchIndex.index!.storeFor(ctx) }));
const embedding = vi.hoisted(() => ({ fails: false, calls: 0 }));
vi.mock("@/lib/agents/embeddings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/embeddings")>()),
  embedForSearch: async (items: Array<{ content: string }>) => {
    embedding.calls += 1;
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
  }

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

  it("says a save held indexed words only when words that weren't held before are held after", () => {
    const open = { answer: MONEY };
    const held = { answer: MONEY, capHeld: true as const };
    expect(capHeldIndexed([open], [held])).toBe(true);
    // Moved to another question, the same words.
    expect(capHeldIndexed([open, { answer: "TBD" }], [{ answer: "TBD" }, held])).toBe(true);
    expect(capHeldIndexed([held], [held])).toBe(false);
    expect(capHeldIndexed([open], [{ answer: `${MONEY} Thank you.`, capHeld: true }])).toBe(false);
    expect(capHeldIndexed([open], [open])).toBe(false);
  });
});
