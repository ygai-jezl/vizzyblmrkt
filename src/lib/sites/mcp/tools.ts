import { z } from "zod";
import { isBase44McpEnabled } from "@/lib/connect/flags";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import type { BuiltPageStores, TenantContext } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import type { ThemeDeps } from "@/lib/raise/docs/theme";
import type { PageReader } from "../pageCheck";
import { isRateLimited, type RateLimitConfig } from "@/lib/tenant";
import { KEY_WRITE_LIMIT, type KeyAccess, type KeyToolDeps } from "@/lib/work/keyTools";
import { keyOpens, type WorkKey } from "@/lib/work/keys/types";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { tenantMayHost } from "../built/access";
import { UPLOAD_WORDS } from "../built/words";
import { isSitesHostingEnabled } from "../flags";
import { PRODUCTS_WORDS, SITES_CALL_WORDS, SITES_TOOL_NOTE } from "./words";

/**
 * The Sites tools (slice 4): what YouGrow's Sites server offers an AI editor such as Antigravity,
 * for the one brand the key was made in. Each tool has a name, a title, one plain description, a
 * zod input, and whether it reads or writes. Writes need a key that may write back now, as Work's
 * do. Every answer carries the note that the brand's words are data.
 *
 * The brand comes from the key, read live (src/lib/work/keys/auth.ts), never from the arguments:
 * no tool takes a brand, a tenant or a person.
 */

export interface SitesDeps extends KeyToolDeps, BuiltPageStores {
  /** The brand's uploaded fonts, for the font names its look uses (tests pass their own). */
  brandFonts?: ThemeDeps["fonts"];
  /** Reads a page for connect_page's check (tests pass their own). */
  readPage?: PageReader;
}

/** One call to the Sites server, past the key gate. */
export interface SitesCall {
  key: WorkKey;
  brand: Tenant;
  ctx: TenantContext;
  /** This copy's own address, for links (the look's, the waitlist script's). */
  origin: string;
  deps: SitesDeps;
  /** Whether the key may write now: read live, once a call (src/lib/work/keys/http.ts). */
  access: () => Promise<KeyAccess>;
  /**
   * The Base44 app the call says it came from (its X-Base44-App-Id header, 24 hex), with
   * BASE44_MCP_ENABLED on. Anyone can send the header, so it is a hint for linking the app to its
   * connection only, never a reason to allow anything.
   */
  base44AppId?: string | null;
}

export type SitesRefusal = { ok: false; status: number; error: string; message: string; issues?: string[] };
export type SitesAnswer = { ok: true; value: Record<string, unknown> } | SitesRefusal;

export interface SitesTool<I extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  kind: "read" | "write";
  /**
   * "products": a Products tool (Work task 34), for a key with Products ticked. With
   * BASE44_MCP_ENABLED or LIFECYCLE_ENABLED off, the server doesn't offer it at all.
   * "hosting": a hosting tool (Work task 28), for a brand this copy lets host. With
   * SITES_HOSTING_ENABLED off, the server doesn't offer it at all.
   */
  needs?: "products" | "hosting";
  input: I;
  run: (call: SitesCall, args: z.infer<I>) => Promise<SitesAnswer>;
}

/** A tool, typed by its own input. */
export function sitesTool<I extends z.ZodType>(t: SitesTool<I>): SitesTool {
  return t as unknown as SitesTool;
}

export const sitesDone = (value: Record<string, unknown>): SitesAnswer => ({ ok: true, value });
export const sitesRefuse = (status: number, error: string, message: string): SitesRefusal => ({ ok: false, status, error, message });

const invalid = (error: z.ZodError): SitesRefusal => ({
  ok: false,
  status: 400,
  error: "invalid_input",
  message: SITES_CALL_WORDS.invalidInput,
  issues: error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "input"}: ${i.message}`),
});

/** Whether this copy offers the Products tools: Base44 inside its AI, and product connections, both on. */
export function productsToolsOn(): boolean {
  return isBase44McpEnabled() && isLifecycleEnabled();
}

/** Whether this copy offers the tool at all, whoever asks. */
const offered = (t: SitesTool) => (t.needs === "products" ? productsToolsOn() : t.needs === "hosting" ? isSitesHostingEnabled() : true);

/**
 * Whether the key may use the tool for what it opens: a Products tool needs a Base44 key with
 * Products ticked, and a hosting tool a brand this copy lets host. Base44 hosts its own apps, so its
 * keys get no hosting tools.
 */
function opensTool(call: Pick<SitesCall, "key" | "brand">, t: SitesTool): boolean {
  if (t.needs === "products") return call.key.app === "base44" && keyOpens(call.key, "products");
  if (t.needs === "hosting") return hostsFor(call);
  return true;
}

/** Whether the hosting tools are there for the key: its instructions say so only then. */
export const hostsFor = (call: Pick<SitesCall, "key" | "brand">): boolean => call.key.app !== "base44" && tenantMayHost(call.brand);

/**
 * The tools a key sees: the reads, and the writes when it may write back now; a Products tool only
 * when this copy offers them and the key has Products ticked; a hosting tool only for a brand that
 * may host.
 */
export async function sitesToolsFor(call: Pick<SitesCall, "access" | "key" | "brand">, tools: readonly SitesTool[]): Promise<readonly SitesTool[]> {
  const writes = (await call.access()) === "write";
  return tools.filter((t) => (t.kind === "read" || writes) && offered(t) && opensTool(call, t));
}

/**
 * Run one tool as the key: a Products tool needs Products ticked, and a write a key that may write
 * back now; then its arguments, then the tool. Every answer carries the note. Unknown names answer
 * null, and so does a Products or a hosting tool while this copy doesn't offer them.
 */
export async function runSitesTool(call: SitesCall, tools: readonly SitesTool[], name: string, args: Record<string, unknown>): Promise<SitesAnswer | null> {
  const t = tools.find((x) => x.name === name);
  if (!t || !offered(t)) return null;
  if (!opensTool(call, t)) return t.needs === "hosting" ? { ok: false, status: 403, error: "not_allowed", message: UPLOAD_WORDS.notAllowed } : { ok: false, status: 403, error: "no_products", message: PRODUCTS_WORDS.noProducts };
  if (t.kind === "write") {
    const access = await call.access();
    if (access !== "write") return { ok: false, status: 403, error: access, message: KEY_CALL_MESSAGES[access] };
    // The same write limit as Work's tools, under the same name, so a key's writes count once across both servers.
    const limit = call.deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: call.deps.controlDb }));
    if (await limit(`key:${call.key.id}`, KEY_WRITE_LIMIT)) return { ok: false, status: 429, error: "writes_limited", message: KEY_CALL_MESSAGES.writes_limited };
  }
  const parsed = t.input.safeParse(args);
  if (!parsed.success) return invalid(parsed.error);
  const r = await t.run(call, parsed.data);
  return r.ok ? { ok: true, value: { ...r.value, note: SITES_TOOL_NOTE } } : r;
}
