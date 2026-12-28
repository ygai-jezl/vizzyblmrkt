import { strToU8 } from "fflate";
import { vi } from "vitest";
import type { TenantContext } from "@/lib/tenant";
import { FakeBuiltPageStore } from "@/lib/tenant/testing/fakeBuiltPageStore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { FakeLivePageStore } from "@/lib/tenant/testing/fakeLivePageStore";
import type { WorkKey } from "@/lib/work/keys/types";
import { checkPage, getBuiltPage, passForDraft, saveDraft } from "../drafts";
import { passHash } from "../pass";
import { publishBuiltPage, type PublishDeps } from "../publish";

/**
 * Two made-up brands that may host, each with an address and an idea called `spring`, for tests of
 * publishing pages from an editor. Fernhill has a second idea, `fern`, with no page saved.
 */

export const T0 = Date.parse("2026-06-01T10:00:00.000Z");
export const ORIGIN = "https://app.example";
export const PAGES_HOST = "pages.example.com";
export const FERN: TenantContext = { tenantId: "ten_fernhill", region: "eu", userId: "uid_nina", role: "admin", source: "idtoken" };
export const LUMEN: TenantContext = { tenantId: "ten_lumen", region: "us", userId: "uid_omar", role: "admin", source: "idtoken" };

const SWITCHES = ["SITES_HOSTING_ENABLED", "SITES_COMPONENTS_ENABLED", "SITES_PAGE_KEYS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_MCP_ENABLED", "SITES_MORE_EDITORS_ENABLED", "SITES_EDITOR_DOOR_ENABLED", "WORK_ENABLED", "WORK_KEYS_ENABLED"];

/** A page that passes every check for a brand's idea, with some words to tell it by. */
export const goodPage = (words: string, key: string, policy = "https://fernhill.example/privacy") =>
  `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>${words}</title><script src="${ORIGIN}/sites.js" defer></script></head><body><h1>${words}</h1><yg-waitlist key="${key}"></yg-waitlist><a href="${policy}">Privacy</a></body></html>`;

export class World {
  readonly db = new FakeFirestore();
  readonly builtPages = new FakeBuiltPageStore();
  readonly livePages = new FakeLivePageStore();
  nowMs = T0;
  readonly deps: PublishDeps = { db: this.db, controlDb: this.db, builtPages: this.builtPages, livePages: this.livePages, now: () => new Date(this.nowMs) };

  constructor() {
    for (const k of SWITCHES) vi.stubEnv(k, "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "site_hosting");
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "a-test-signing-key");
    vi.stubEnv("EMAIL_DEFAULT_PRIVACY_URL", "");
    vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", ORIGIN);
    vi.stubEnv("SITES_PAGES_HOST", PAGES_HOST);
    this.livePages.now = T0;
    const at = new Date(T0).toISOString();
    for (const [id, region, name, address] of [["ten_fernhill", "eu", "Fernhill Plants", "fernhill"], ["ten_lumen", "us", "Lumen Bikes", "lumen"]] as const) {
      this.db.seed("tenants", id, { tenantName: name, rootDomain: `${address}.example`, allowedOrigins: [`https://${address}.example`], ownerId: "uid_nina", createdAt: at, updatedAt: at, region, status: "active", grantedFeatures: ["site_hosting"], emailSenderConfig: { privacyPolicyUrl: "https://fernhill.example/privacy" }, siteAddress: { name: address, old: [], since: at } });
      this.db.seed("site_addresses", address, { name: address, tenantId: id, createdAt: at });
    }
    this.idea("ten_fernhill", "spring", "Spring box", { idea: { status: "exploring" } });
    this.idea("ten_fernhill", "fern", "Fern club");
    this.idea("ten_lumen", "ride", "Night rides");
  }

  idea(tenantId: string, id: string, waitlistName: string, more: Record<string, unknown> = {}): void {
    const at = new Date(T0).toISOString();
    this.db.seed("campaigns", id, { tenantId, waitlistName, hideCounts: false, configurationStyleJson: {}, createdAt: at, ...more });
    this.db.seed("launch_page_keys", id, { tenantId, campaignId: id, keyId: `pk_${id}`, createdBy: null, createdAt: at, updatedAt: at, replacedAt: null, replacedBy: null });
  }

  /** Save a page as the idea's draft, as an editor does. The draft's id. */
  async save(ctx: TenantContext, idea: string, words: string, more: Record<string, string> = {}): Promise<string> {
    const pass = await passForDraft(ctx, { id: idea }, { id: "k1" } as WorkKey, this.deps);
    if (typeof pass === "string") throw new Error(pass);
    const files = new Map(Object.entries({ "index.html": goodPage(words, `pk_${idea}`), ...more }).map(([k, v]) => [k, strToU8(v)]));
    const brand = this.db.raw("tenants", ctx.tenantId) as never;
    const checked = await checkPage(ctx, brand, idea, files, ORIGIN, this.deps);
    const saved = await saveDraft(ctx, idea, { hash: passHash(pass.pass), page: { files, bytes: 100, leftOut: [] }, checked, by: "uid_nina", app: "claude_code" }, this.deps);
    if (typeof saved === "string") throw new Error(saved);
    return saved.id;
  }

  page = async (ctx: TenantContext, idea: string) => (await getBuiltPage(ctx, idea, this.deps))!;

  /** Publish what is saved now, over what is live now. */
  async publish(ctx: TenantContext, idea: string) {
    const p = await this.page(ctx, idea);
    return publishBuiltPage(ctx, idea, { draft: p.draft!.id, expectVersion: p.isLive ? p.live!.number : 0, origin: ORIGIN }, this.deps);
  }

  /** Save and publish in one go, and the page after it. */
  async live(ctx: TenantContext, idea: string, words: string, more: Record<string, string> = {}) {
    await this.save(ctx, idea, words, more);
    const done = await this.publish(ctx, idea);
    if (!done.ok) throw new Error(done.error);
    return done.value.page;
  }
}
