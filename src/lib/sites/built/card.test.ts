import { strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant";
import { FakeBuiltPageStore } from "@/lib/tenant/testing/fakeBuiltPageStore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Tenant } from "@/lib/types/tenant";
import { builtCardOf } from "./card";
import { checkPage, passForDraft, saveDraft } from "./drafts";
import type { WorkKey } from "@/lib/work/keys/types";
import { passHash } from "./pass";
import { BUILT_CARD_WORDS, CHECKS_OLD_WORDS } from "./words";

// What Page from your editor is given: where it shows, what it holds, and what it never does.

const ORIGIN = "https://app.example";
const ctx: TenantContext = { tenantId: "ten_a", region: "eu", userId: "uid_nina", role: "member", source: "idtoken" };
const fern = { id: "fern" };
const SWITCHES = ["SITES_HOSTING_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_MCP_ENABLED", "SITES_MORE_EDITORS_ENABLED", "SITES_EDITOR_DOOR_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"];
const HTML = `<!doctype html><title>Fern club</title>`;
const key = { id: "wk_secretkeyid" } as WorkKey;

let db: FakeFirestore;
let builtPages: FakeBuiltPageStore;
let brand: Tenant | null;
const card = (campaign: { id: string; linkOnly?: boolean } = fern, c: TenantContext = ctx) => builtCardOf(c, campaign as never, ORIGIN, { db, builtPages, loadTenant: async () => brand });

async function save() {
  const deps = { db, builtPages };
  const pass = await passForDraft(ctx, fern, key, deps);
  if (typeof pass === "string") throw new Error(pass);
  const files = new Map([["index.html", strToU8(HTML)]]);
  const checked = await checkPage(ctx, brand, "fern", files, ORIGIN, deps);
  await saveDraft(ctx, "fern", { hash: passHash(pass.pass), page: { files, bytes: HTML.length, leftOut: [] }, checked, by: "uid_nina", app: "cursor" }, deps);
}

beforeEach(() => {
  for (const k of SWITCHES) vi.stubEnv(k, "true");
  vi.stubEnv("GRANTED_ONLY_FEATURES", "site_hosting");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "a-test-signing-key");
  vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
  db = new FakeFirestore();
  db.seed("campaigns", "fern", { tenantId: "ten_a", waitlistName: "Fern club", createdAt: "2026-06-01T10:00:00.000Z" });
  builtPages = new FakeBuiltPageStore();
  brand = { id: "ten_a", grantedFeatures: ["site_hosting"] } as unknown as Tenant;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Page from your editor's facts", () => {
  it("are none with the switch off, for a brand not allowed, a brand that isn't there, or a link only list", async () => {
    await save();
    expect(await card()).not.toBeNull();
    expect(await card({ id: "fern", linkOnly: true })).toBeNull();
    brand = { id: "ten_a" } as unknown as Tenant;
    expect(await card()).toBeNull();
    brand = null;
    expect(await card()).toBeNull();
    brand = { id: "ten_a", grantedFeatures: ["site_hosting"] } as unknown as Tenant;
    vi.stubEnv("SITES_HOSTING_ENABLED", "false");
    expect(await card()).toBeNull();
  });

  it("say nothing is saved before the first save, a pass given out or not", async () => {
    expect(await card()).toEqual({ draft: null, problem: null, hosting: null });
    await passForDraft(ctx, fern, key, { db, builtPages });
    expect(await card()).toEqual({ draft: null, problem: null, hosting: null });
  });

  it("hold the draft and its checks, and never the pass, the key, who saved it or another brand's", async () => {
    await save();
    const shown = (await card())!;
    expect(shown.problem).toBeNull();
    expect(shown.draft).toMatchObject({ files: 1, bytes: HTML.length, editor: "Grok Build (Cursor)" });
    expect(shown.draft!.checks.find((c) => c.code === "title")).toEqual({ code: "title", result: "passed", message: "The page has a title." });
    expect(JSON.stringify(shown)).not.toMatch(/wk_secretkeyid|uid_nina|checkedAgainst/);
    expect(await card(fern, { ...ctx, tenantId: "ten_b" })).toEqual({ draft: null, problem: null, hosting: null });
  });

  it("say so when the checks may be old, or when the draft can't be read, never that nothing is saved", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await save();
    brand = { ...brand, emailSenderConfig: { privacyPolicyUrl: "https://ferns.example/privacy" } } as unknown as Tenant;
    builtPages.zips.clear();
    expect(await card()).toMatchObject({ draft: { files: 1 }, problem: CHECKS_OLD_WORDS.files_gone });
    vi.spyOn(db, "collection").mockImplementation(() => {
      throw new Error("down");
    });
    expect(await card()).toEqual({ draft: null, problem: BUILT_CARD_WORDS.unreadable, hosting: null });
  });

  it("say so when the brand can't be read, but only where a page is saved: nobody knows if it may host", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const noBrand = () => builtCardOf(ctx, fern as never, ORIGIN, { db, builtPages, loadTenant: async () => Promise.reject(new Error("down")) });
    expect(await noBrand()).toBeNull();
    await save();
    expect(await noBrand()).toEqual({ draft: null, problem: BUILT_CARD_WORDS.unreadable, hosting: null });
  });
});
