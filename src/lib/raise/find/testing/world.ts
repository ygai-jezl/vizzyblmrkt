import { connect, type ServiceDeps } from "@/lib/connectors/service";
import { fakeMcpServer, withMeta } from "@/lib/connectors/testing/mcpServer";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { boardWorld } from "@/lib/raise/pipeline/testing/world";
import type { RaiseKit } from "@/lib/raise/pipeline/presets";
import type { TenantContext } from "@/lib/tenant/types";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/**
 * For tests only: a brand with an investor board and a made-up tool that finds investors (Acme Funds,
 * testFirmsManifest), which each test mocks into the registry. Every firm is invented.
 */

export const NOW = new Date("2026-12-24T10:00:00.000Z");
export const CONNECTION = "dcn_aaaaaaaaaaaaaaaaaaaa";
export const ADMIN: TenantContext = { tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" };

export const reads = (used: number, cap = 300) => ({ used, cap, left: cap - used, resets: "2027-01-01T00:00:00.000Z" });
export const fund = (title: string, site: string | null, over: Record<string, unknown> = {}) => ({
  title,
  site,
  base: "Denmark",
  rounds: ["pre_seed", "seed"],
  themes: ["food_tech", "fintech"],
  size: { text: "€40M", kind: "target" },
  close: { day: "2026-10-02", kind: "first" },
  page: "https://mcp.example.test/funds/one",
  ...over,
});
export const HARBOUR = fund("Harbour Table Ventures", "https://www.harbourtable.example/about");
export const LARCH = fund("Larch Capital", "larch-capital.example", { base: "Germany", rounds: ["seed"], size: null, close: null });
export const NO_SITE = fund("Quiet Oak Capital", "https://www.linkedin.com/company/quiet-oak");

/** A server whose next answers are `funds.now`, with the reads used counted up. */
export function fundServer(funds: { now: unknown[]; total?: number }) {
  let used = 2;
  return fakeMcpServer({
    tools: {
      my_plan: () => ({ plan: { kind: "basic" }, reads: reads(used) }),
      find_funds: () => {
        used += 1;
        return withMeta({ funds: funds.now, total: funds.total ?? funds.now.length, cut: false }, { reads: reads(used) });
      },
    },
  });
}

export function findSwitches(stub: (name: string, value: string) => void) {
  for (const k of [
    "CONNECTORS_ENABLED",
    "CONNECTOR_MCP_ENABLED",
    "CONNECTOR_INVESTORS_ENABLED",
    "AUDIENCE_PERSON_LINKS_ENABLED",
    "AUDIENCE_ONE_VIEW_ENABLED",
    "ONTOLOGY_PERSON_IDS_ENABLED",
    "AUDIENCE_FIELDS_ENABLED",
    "AUDIENCE_ADD_PERSON_ENABLED",
    "RAISE_PIPELINE_ENABLED",
    "RAISE_PASTE_ENABLED",
    "PASTE_KEEP_ALL_ENABLED",
    "NEXT_PUBLIC_NAV_V2_ENABLED",
    "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED",
    "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED",
  ])
    stub(k, "true");
  stub("CONNECTORS_VAULT_KEY", Buffer.alloc(32, 7).toString("base64"));
}

/** The same, with A person at each firm on (RAISE_FOUND_FIRMS_ENABLED and what it needs). */
export function foundFirmsSwitches(stub: (name: string, value: string) => void) {
  findSwitches(stub);
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_REASONS_ENABLED", "RAISE_FOUND_FIRMS_ENABLED"]) stub(k, "true");
}

/** A made-up firm in Companies, as a tool's card adds one unless `over` says otherwise. Its id. */
export function seedFirm(db: FakeFirestore, domain: string, name: string | null, over: Record<string, unknown> = {}, tenantId = ADMIN.tenantId): string {
  const id = deterministicCompanyId(tenantId, domain);
  const at = "2026-12-24T09:00:00.000Z";
  db.seed("companies", id, {
    tenantId,
    domain,
    name,
    enrichmentStatus: "manual",
    profile: null,
    source: "import",
    contactCount: 0,
    searchTokens: [domain],
    addedBy: { kind: "member", id: "u_admin", at, via: "tool", source: "Acme Funds on 24 Dec 2026" },
    createdAt: at,
    updatedAt: at,
    ...over,
  });
  return id;
}

/** Set the brand's board up, and connect the made-up tool when `connected`. */
export async function findWorld(db: FakeFirestore, deps: ServiceDeps, opts: { kit?: RaiseKit; connected?: boolean; ctx?: TenantContext } = {}) {
  const ctx = opts.ctx ?? ADMIN;
  const board = await boardWorld(db, { ctx, kit: opts.kit ?? "raising" });
  if (opts.connected !== false) {
    const r = await connect(ctx, { kind: "human", uid: ctx.userId!, role: "admin" }, "acme-funds", { fields: { apiKey: "made_up_key_0000000000" } }, deps);
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
  return board;
}
