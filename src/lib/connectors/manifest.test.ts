import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MEANINGS } from "@/lib/metrics/meanings";
import { collectedStream, ConnectorManifestSchema, firmsStreamOf, givesFiles, givesFirms, LIVE_BY, LIVE_BY_JOINS, LIVE_LIMITS, MCP_HOOKS, mcpMethod, needsAction, oauthMethod, parseManifest, pastedFieldsOf, PLATFORM_SWITCHES, RESERVED_CONNECTOR_IDS, rowsCapOf, shareMethod, streamOf, takesDaysOf, tokenMethod, type ConnectorManifestInput } from "./manifest";
import { cloudflareManifest } from "./manifests/cloudflare";
import { ga4Manifest } from "./manifests/ga4";
import { googleDriveManifest } from "./manifests/googleDrive";
import { searchConsoleManifest } from "./manifests/searchConsole";
import { MANIFESTS } from "./registry";
import { testFirmsManifest, testMcpManifest } from "./testing/mcpServer";

/** Every string anywhere in a value, for the house style check. */
function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const base = (): ConnectorManifestInput => clone(cloudflareManifest);
const issues = (m: unknown) => {
  const r = ConnectorManifestSchema.safeParse(m);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe("connector manifests", () => {
  it.each(MANIFESTS.map((m) => [(m as { id: string }).id, m]))("%s parses", (_id, m) => {
    expect(issues(m)).toEqual([]);
  });

  it.each(MANIFESTS.map((m) => [(m as { id: string }).id, m]))("%s is pure data: a JSON round trip changes nothing", (_id, m) => {
    expect(clone(m)).toEqual(m);
    expect(parseManifest(clone(m))).toEqual(parseManifest(m));
  });

  it.each(MANIFESTS.map((m) => [(m as { id: string }).id, m]))("%s names only meanings that exist", (_id, m) => {
    for (const p of parseManifest(m).produces) for (const k of p.measures) expect(Object.keys(MEANINGS), k).toContain(k);
  });

  it("each connector declares the kind of data it gives, so features read it by kind (ADR-0019)", () => {
    expect(parseManifest(searchConsoleManifest).uses).toEqual(["vizzy.read", "signals.search"]);
    expect(parseManifest(ga4Manifest).uses).toEqual(["vizzy.read", "signals.traffic"]);
    expect(parseManifest(cloudflareManifest).uses).toEqual(["vizzy.read", "signals.bots"]);
  });

  it.each(MANIFESTS.map((m) => [(m as { id: string }).id, m]))("%s calls only bare https hosts", (_id, m) => {
    const parsed = parseManifest(m);
    for (const h of parsed.api.hosts) expect(h).toMatch(/^[a-z0-9.-]+$/);
    expect(parsed.api.hosts).toContain(new URL(parsed.verify.url).hostname);
  });

  it.each(MANIFESTS.map((m) => [(m as { id: string }).id, m]))("%s writes in house style", (_id, m) => {
    for (const text of stringsIn(m).filter((s) => !/^https:\/\//.test(s) && !s.startsWith("^"))) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
  });

  it("refuses the reserved ids, a bad id and a hook named for another connector", () => {
    for (const id of RESERVED_CONNECTOR_IDS) expect(issues({ ...base(), id }).join()).toContain("reserved");
    expect(issues({ ...base(), id: "Cloud Flare" }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), hooks: { live: "github.zoneDaily" } }).join()).toContain("connector's own name");
  });

  it("refuses the platform's own switches, as a connector's switch or a sign in method's", () => {
    for (const name of PLATFORM_SWITCHES) {
      expect(issues({ ...base(), switch: name }).join()).toContain("platform switch");
      const ga4 = clone(ga4Manifest) as ConnectorManifestInput;
      const signIn = { ...ga4.connect[0]!, switch: name };
      expect(issues({ ...ga4, connect: [signIn, ...ga4.connect.slice(1)] }).join()).toContain("platform switch");
    }
    expect(RESERVED_CONNECTOR_IDS).toContain("signals");
  });

  it("collects at most one stream, through its own collect hook, by groupings it can read, for at most 90 days", () => {
    for (const m of MANIFESTS) {
      const parsed = parseManifest(m);
      const stream = collectedStream(parsed);
      // Stripe and ChartMogul are read live only: money never adds up in kept totals, and paying customers is a level.
      // Papermark's totals cover a link's whole life, read for one link at a time, so nothing is kept.
      // Carta's cap table is money and totals as they stand now, read live, so nothing is kept.
      // Google Drive and Slides gives files, and Fund Momentum firms, so neither has anything to collect.
      if (parsed.id === "stripe" || parsed.id === "chartmogul" || parsed.id === "papermark" || parsed.id === "carta" || givesFiles(parsed) || givesFirms(parsed)) {
        expect(stream).toBeNull();
        expect(parsed.hooks.collect).toBeUndefined();
        continue;
      }
      expect(stream!.collect.keepDays).toBe(90);
      expect(stream!.collect.rowsPerDay).toBe(500);
      expect(parsed.hooks.collect).toBeDefined();
    }
    const m = base();
    const stream = m.produces[0]!;
    expect(issues({ ...m, hooks: { live: m.hooks.live, accounts: m.hooks.accounts } }).join()).toContain("needs hooks.collect");
    expect(issues({ ...m, produces: [{ ...stream, collect: undefined }] }).join()).toContain("hooks.collect needs a stream");
    expect(issues({ ...m, produces: [{ ...stream, collect: { ...stream.collect!, by: ["page"] } }] }).join()).toContain("not one of its liveBy");
    expect(issues({ ...m, produces: [{ ...stream, collect: { ...stream.collect!, keepDays: 120 } }] }).length).toBeGreaterThan(0);
    expect(issues({ ...m, produces: [stream, { ...stream, stream: "zone_other" }] }).join()).toContain("at most one stream is collected");
    expect(issues({ ...m, hooks: { ...m.hooks, collect: "github.collectDays" } }).join()).toContain("connector's own name");
  });

  it("refuses an undeclared verify host, a host with a scheme or port, and an http link", () => {
    expect(issues({ ...base(), verify: { ...base().verify, url: "https://evil.example/graphql" } }).join()).toContain("declared host");
    const api = base().api;
    expect(issues({ ...base(), api: { ...api, hosts: ["https://api.cloudflare.com"] } }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), api: { ...api, hosts: ["api.cloudflare.com:8443"] } }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), verify: { ...base().verify, url: "http://api.cloudflare.com/client/v4/graphql" } }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), verify: { ...base().verify, url: "https://api.cloudflare.com:444/x" } }).length).toBeGreaterThan(0);
  });

  it("refuses a measure with no meaning, a numbers stream with none, and a liveBy with no key", () => {
    const m = base();
    const stream = m.produces[0]!;
    expect(issues({ ...m, produces: [{ ...stream, measures: ["cfNope"] }] }).join()).toContain("meanings.ts");
    expect(issues({ ...m, produces: [{ ...stream, measures: [] }] }).join()).toContain("at least one measure");
    expect(issues({ ...m, produces: [{ ...stream, liveBy: ["page"] }] }).join()).toContain("no key that joins");
    expect(issues({ ...m, produces: [{ ...stream, joins: { page: "page" } }] }).join()).toContain("not one of its keys");
  });

  it("joins a landing page on page, and refuses a page filter, or a time zone, it can't honour", () => {
    const m = base();
    const stream = m.produces[0]!;
    const landing = { ...stream, keys: ["day", "landing"], joins: { day: "day" as const, landing: "page" as const }, liveBy: ["day" as const, "landing" as const] };
    expect(issues({ ...m, produces: [landing] })).toEqual([]);
    expect(issues({ ...m, produces: [{ ...stream, liveBy: ["landing"] }] }).join()).toContain("no key that joins");
    expect(issues({ ...m, produces: [{ ...stream, liveFilters: ["page"] }] }).join()).toContain("liveFilters page has no key");
    expect(issues({ ...m, produces: [{ ...landing, liveFilters: ["page"] }] })).toEqual([]);
    expect(issues({ ...m, produces: [{ ...stream, timeZone: "Mars/Olympus" }] }).join()).toContain("IANA time zone");
    expect(streamOf(parseManifest(searchConsoleManifest), "search_performance")).toMatchObject({ timeZone: "America/Los_Angeles", liveFilters: ["page"] });
  });

  it("reads what brought an action only for one action at a time", () => {
    const m = clone(ga4Manifest);
    const at = m.produces.findIndex((p) => p.stream === "site_actions");
    const withStream = (over: object) => ({ ...m, produces: m.produces.map((p, i) => (i === at ? { ...p, ...over } : p)) });
    expect(issues(withStream({}))).toEqual([]);
    expect(issues(withStream({ liveFilters: undefined })).join()).toContain("a stream read by tag is about one action: it needs liveFilters action");
    // Without tags, a stream may give every action by name and nothing else.
    expect(issues(withStream({ liveFilters: undefined, liveBy: ["action"] }))).toEqual([]);
    const [actions, traffic] = [streamOf(parseManifest(ga4Manifest), "site_actions")!, streamOf(parseManifest(ga4Manifest), "site_traffic")!];
    expect(LIVE_BY.filter((by) => needsAction(actions, by))).toEqual(LIVE_BY.filter((by) => by !== "action"));
    expect(LIVE_BY.some((by) => needsAction(traffic, by))).toBe(false);
  });

  it("says what a stream with a switch of its own reads in a line that comes and goes with it", () => {
    const m = clone(ga4Manifest);
    const both = "a stream with a switch and a shares line that names it come together";
    expect(issues({ ...m, shares: m.shares.filter((s) => !s.stream) }).join()).toContain(both);
    expect(issues({ ...m, shares: m.shares.map((s) => (s.stream ? { ...s, stream: "orders" } : s)) }).join()).toContain(both);
    expect(issues({ ...m, produces: m.produces.map((p) => ({ ...p, switch: undefined })) }).join()).toContain(both);
    expect(issues({ ...m, produces: m.produces.map((p) => (p.switch ? { ...p, switch: "SOMETHING_ELSE" } : p)) }).length).toBeGreaterThan(0);
    expect(issues({ ...m, shares: m.shares.map((s) => (s.stream ? { ...s, direction: "never" } : s)) }).join()).toContain("only a read line is about a stream");
  });

  it("refuses a permission or scope with no shares line, and shares with no Never line", () => {
    const m = base();
    expect(issues({ ...m, shares: m.shares.map((s) => ({ ...s, needs: [] })) }).join()).toContain("has no shares line");
    expect(issues({ ...m, shares: m.shares.filter((s) => s.direction !== "never") }).join()).toContain("never read or written");
  });

  it("refuses functions, a secret account field and a public auth field", () => {
    expect(issues({ ...base(), hooks: { live: () => null } }).length).toBeGreaterThan(0);
    const m = base();
    const method = m.connect[0] as Extract<ConnectorManifestInput["connect"][number], { method: "token_fields" }>;
    expect(issues({ ...m, connect: [{ ...method, account: "token" }] }).join()).toContain("account must name");
    expect(issues({ ...m, connect: [{ ...method, auth: { field: "zoneId", scheme: "Bearer" } }] }).join()).toContain("auth.field");
    const extra = { key: "note", label: "Note", secret: false, pattern: "^.+$", minLength: 1, maxLength: 20 };
    expect(issues({ ...m, connect: [{ ...method, fields: [...method.fields, extra] }] }).join()).toContain("neither the account nor a secret");
    expect(issues({ ...m, connect: [{ ...method, fields: method.fields.map((f) => ({ ...f, pattern: "[a-z]+" })) }] }).length).toBeGreaterThan(0);
  });

  it("takes a tile's two letters only as two capitals or digits", () => {
    expect(parseManifest(cloudflareManifest).initials).toBe("CF");
    expect(parseManifest(searchConsoleManifest).initials).toBeUndefined();
    for (const bad of ["C", "cf", "CFX", "C-"]) expect(issues({ ...base(), initials: bad }).join(), bad).toContain("two capital letters or digits");
  });

  it("takes marks only as svg or png files in the connector's own folder on this site", () => {
    const icon = { light: "/marks/connectors/cloudflare/icon.png", owner: "Cloudflare, Inc." };
    expect(issues({ ...base(), icon })).toEqual([]);
    expect(issues({ ...base(), icon: { ...icon, dark: "/marks/connectors/cloudflare/icon-dark.svg" } })).toEqual([]);
    const bad = [
      "https://www.cloudflare.com/logo.png",
      "//cdn.example/x.png",
      "/marks/connectors/cloudflare/icon.gif",
      "/marks/connectors/cloudflare/../../secret.png",
      "/marks/connectors/cloudflare/sub/icon.png",
      "/marks/connectors/cloudflare/Icon.png",
      "/marks/connectors/cloudflare/icon.svg?x=1",
      "/brand/yougrow-mark.svg",
      "marks/connectors/cloudflare/icon.png",
    ];
    for (const light of bad) expect(issues({ ...base(), icon: { ...icon, light } }).length, light).toBeGreaterThan(0);
    // Another connector's folder, for any of its files.
    expect(issues({ ...base(), icon: { ...icon, light: "/marks/connectors/search-console/icon.png" } }).join()).toContain("not in the connector's own folder");
    const lockup = { light: "/marks/connectors/cloudflare/wide.png", href: "https://www.cloudflare.com/", alt: "Cloudflare", width: 189, height: 50 };
    expect(issues({ ...base(), icon: { ...icon, lockup } })).toEqual([]);
    expect(issues({ ...base(), icon: { ...icon, lockup: { ...lockup, dark: "/marks/connectors/ga/wide.png" } } }).join()).toContain("not in the connector's own folder");
    expect(issues({ ...base(), icon: { ...icon, lockup: { ...lockup, href: "http://www.cloudflare.com/" } } }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), icon: { ...icon, lockup: { ...lockup, href: undefined } } }).length).toBeGreaterThan(0);
    // A mark names its owner, and nothing else rides along.
    expect(issues({ ...base(), icon: { light: icon.light } }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), icon: { ...icon, svg: "<svg onload=alert(1)>" } }).length).toBeGreaterThan(0);
  });

  it("gives every built-in connector its marks, owned by Google, Cloudflare, Vizzybl, Stripe, ChartMogul, Papermark, Carta or Fund Momentum, and keeps the letters as the fallback", () => {
    const icons = MANIFESTS.map((m) => parseManifest(m)).map((m) => [m.id, m.icon?.owner, m.icon?.light]);
    expect(icons).toEqual([
      ["search-console", "Google LLC", "/marks/connectors/search-console/icon.png"],
      ["google-analytics", "Google LLC", "/marks/connectors/google-analytics/icon.svg"],
      ["cloudflare", "Cloudflare, Inc.", "/marks/connectors/cloudflare/icon.png"],
      ["vizzybl", "Vizzybl", "/marks/connectors/vizzybl/icon.png"],
      ["stripe", "Stripe, Inc.", "/marks/connectors/stripe/icon.svg"],
      ["chartmogul", "ChartMogul", "/marks/connectors/chartmogul/icon.svg"],
      ["papermark", "Papermark", "/marks/connectors/papermark/icon.svg"],
      ["carta", "Carta", "/marks/connectors/carta/icon.svg"],
      ["fund-momentum", "Fund Momentum", "/marks/connectors/fund-momentum/icon.svg"],
      ["google-drive", "Google LLC", "/marks/connectors/google-drive/icon.png"],
    ]);
    expect(parseManifest(cloudflareManifest).initials).toBe("CF");
    // Only Google Analytics asks for its wide logo beside its data, linked to it, at least 154 by 50.
    const lockups = MANIFESTS.map((m) => parseManifest(m).icon?.lockup).filter(Boolean);
    expect(lockups).toHaveLength(1);
    // Straight into Google Analytics, the same place as its home, so the source line lets people check the numbers there.
    expect(lockups[0]).toMatchObject({ href: "https://analytics.google.com/", alt: "Google Analytics" });
    expect(lockups[0]!.href).toBe(ga4Manifest.home);
    expect(lockups[0]!.width).toBeGreaterThanOrEqual(154);
    expect(lockups[0]!.height).toBeGreaterThanOrEqual(50);
  });

  it("refuses unknown keys anywhere, so a typo never passes quietly", () => {
    expect(issues({ ...base(), colour: "orange" }).length).toBeGreaterThan(0);
    expect(issues({ ...base(), api: { ...base().api, followRedirects: true } }).length).toBeGreaterThan(0);
  });

  it("has a sign in ask for one scope that a shares line names, with a picker named for the connector", () => {
    const sc = clone(searchConsoleManifest) as ConnectorManifestInput;
    const parsed = parseManifest(sc);
    expect(oauthMethod(parsed)?.scopes).toEqual(["https://www.googleapis.com/auth/webmasters.readonly"]);
    expect(tokenMethod(parsed)).toBeNull();
    expect(oauthMethod(parseManifest(cloudflareManifest))).toBeNull();
    const two = { method: "oauth_pkce", client: "google", scopes: ["https://www.googleapis.com/auth/webmasters.readonly", "https://www.googleapis.com/auth/analytics.readonly"] };
    expect(issues({ ...sc, connect: [two] }).length).toBeGreaterThan(0);
    expect(issues({ ...sc, shares: sc.shares.map((s) => ({ ...s, needs: [] })) }).join()).toContain("has no shares line");
    expect(issues({ ...sc, hooks: { live: sc.hooks.live } }).join()).toContain("needs hooks.accounts");
    expect(issues({ ...sc, hooks: { ...sc.hooks, accounts: "cloudflare.zones" } }).join()).toContain("connector's own name");
  });

  it("has share access name its role, its one scope with a shares line, and where to add the address", () => {
    const sc = clone(searchConsoleManifest) as ConnectorManifestInput;
    const parsed = parseManifest(sc);
    expect(shareMethod(parsed)).toMatchObject({ role: "Restricted", scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] });
    expect(shareMethod(parseManifest(cloudflareManifest))).toBeNull();
    const share = sc.connect.find((c) => c.method === "share_access")!;
    const other = { ...share, scopes: ["https://www.googleapis.com/auth/analytics.readonly"] };
    expect(issues({ ...sc, connect: [sc.connect[0]!, other] }).join()).toContain("has no shares line");
    expect(issues({ ...sc, connect: [sc.connect[0]!, { ...share, steps: [] }] }).length).toBeGreaterThan(0);
    expect(issues({ ...sc, connect: [sc.connect[0]!, { ...share, scopes: [] }] }).length).toBeGreaterThan(0);
    expect(issues({ ...sc, connect: [share], hooks: { live: sc.hooks.live } }).join()).toContain("needs hooks.accounts");
  });

  it("finds a manifest's token method and streams", () => {
    const m = parseManifest(cloudflareManifest);
    expect(tokenMethod(m)?.auth.field).toBe("token");
    expect(streamOf(m, "zone_daily")?.measures).toEqual(["cfRequests", "cfPageViews", "cfVisits", "cfUniqueVisitors"]);
    expect(streamOf(m, "nope")).toBeNull();
    expect(() => parseManifest({ ...base(), id: "browse" })).toThrow(/bad_connector_manifest:browse:id: a reserved id/);
  });
});

describe("sharing one connection across an organisation's brands (Connectors 3)", () => {
  it("gives each built connector its own organisation budget, and says where a quota answer holds", () => {
    expect(parseManifest(searchConsoleManifest).api.limits.source).toEqual({ perMinute: 100, perHour: 1500, holds: "connection" });
    expect(parseManifest(ga4Manifest).api.limits.source).toEqual({ perMinute: 40, perHour: 480, holds: "part" });
    expect(parseManifest(cloudflareManifest).api.limits.source).toEqual({ perMinute: 40, perHour: 600, holds: "connection", holdMinutes: 5 });
    // Each stays under the provider's own limits: Search Console 1,200 a minute per user, Cloudflare 300 GraphQL queries per 5 minutes.
    expect(parseManifest(searchConsoleManifest).api.limits.source!.perMinute).toBeLessThan(1200);
    expect(parseManifest(cloudflareManifest).api.limits.source!.perMinute * 5).toBeLessThan(300);
  });

  it("never shares a connector with a personal stream", () => {
    const m = base();
    (m.produces[0] as { personal: boolean }).personal = true;
    (m.produces[0] as { collect?: unknown }).collect = undefined;
    (m.hooks as { collect?: string }).collect = undefined;
    expect(issues(m)).toContain(": a connector with a personal stream is never shared (limits.source)");
    m.api.limits.source = undefined;
    expect(issues(m)).not.toContain(": a connector with a personal stream is never shared (limits.source)");
  });
});


describe("connectors that read an MCP server (ADR-0019)", () => {
  const mcp = (): ConnectorManifestInput => clone(testMcpManifest) as unknown as ConnectorManifestInput;
  const method = (m: ConnectorManifestInput) => m.connect[0] as Extract<ConnectorManifestInput["connect"][number], { method: "mcp" }>;
  type KeyAuth = Extract<ReturnType<typeof method>["auth"], { kind: "bearer" }>;

  it("parses a data only connector: the engine's hooks, every stream with its tool and rows", () => {
    const m = parseManifest(mcp());
    expect(mcpMethod(m)?.url).toBe("https://mcp.example.test/v1/mcp");
    expect(m.hooks).toEqual({ live: MCP_HOOKS.live, collect: MCP_HOOKS.collect });
    expect(pastedFieldsOf(m)).toEqual({ fields: [(method(mcp()).auth as KeyAuth).field], bearer: "apiKey", account: null });
    expect(pastedFieldsOf(parseManifest(cloudflareManifest))).toMatchObject({ bearer: "token", account: "zoneId" });
    expect(clone(mcp())).toEqual(mcp());
  });

  it("names only the engine's hooks, and verifies with POST to its own server", () => {
    expect(issues({ ...mcp(), hooks: { live: "acmeAnswers.live", collect: MCP_HOOKS.collect } }).join()).toContain("reads live with mcp.live");
    expect(issues({ ...mcp(), hooks: { live: MCP_HOOKS.live, collect: "acmeAnswers.collect" } }).join()).toContain("collects with mcp.collect");
    expect(issues({ ...mcp(), hooks: { ...mcp().hooks, accounts: "mcp.accounts" } }).join()).toContain("not hooks.accounts");
    expect(issues({ ...mcp(), verify: { ...mcp().verify, hook: "acmeAnswers.check" } }).join()).toContain("verifies with POST");
    // The engine's hooks are only for a connector that connects by mcp.
    expect(issues({ ...base(), hooks: { ...base().hooks, live: MCP_HOOKS.live } }).join()).toContain("connector's own name");
  });

  it("refuses a server off its hosts, a key that isn't secret, and a permission with no shares line", () => {
    const m = mcp();
    expect(issues({ ...m, connect: [{ ...method(m), url: "https://mcp.elsewhere.test/v1/mcp" }] }).join()).toContain("not on a declared host");
    expect(issues({ ...m, connect: [{ ...method(m), auth: { kind: "bearer", field: { ...(method(m).auth as KeyAuth).field, secret: false } } }] }).join()).toContain("secret field");
    expect(issues({ ...m, connect: [{ ...method(m), permissions: ["Write everything"] }] }).join()).toContain("has no shares line");
    expect(issues({ ...m, connect: [{ ...method(m), auth: { kind: "oauth" } }] }).length).toBeGreaterThan(0);
    expect(issues({ ...m, connect: [method(m), clone(cloudflareManifest).connect[0]!] }).join()).toContain("connects by mcp alone");
    expect(issues({ ...m, api: { ...m.api, limits: { ...m.api.limits, source: { perMinute: 10, perHour: 100, holds: "connection" } } } }).join()).toContain("never shared");
  });

  it("maps every key and every number of a stream, and only those", () => {
    const m = mcp();
    const daily = m.produces[0]!;
    const block = daily.mcp!;
    expect(issues({ ...m, produces: [{ ...daily, mcp: undefined }, ...m.produces.slice(1)] }).join()).toContain("needs an mcp block");
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, keys: {} } }, ...m.produces.slice(1)] }).join()).toContain("mcp.keys");
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, measures: { cfRequests: "count", cfVisits: "visits" } } }, ...m.produces.slice(1)] }).join()).toContain("mcp.measures");
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, rows: "data[0]" } }, ...m.produces.slice(1)] }).length).toBeGreaterThan(0);
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, tool: "has space" } }, ...m.produces.slice(1)] }).length).toBeGreaterThan(0);
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, args: { startDate: "2026-01-01" } } }, ...m.produces.slice(1)] }).join()).toContain("both fixed and filled");
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, fill: { startDate: "from", since: "from" } } }, ...m.produces.slice(1)] }).join()).toContain("a fill is used twice");
    expect(issues({ ...m, produces: [{ ...daily, mcp: { ...block, fill: { startDate: "yesterday" } } }, ...m.produces.slice(1)] }).length).toBeGreaterThan(0);
    // A connector that doesn't connect by mcp has no mcp blocks.
    const cf = base();
    expect(issues({ ...cf, produces: [{ ...cf.produces[0]!, mcp: block }] }).join()).toContain("doesn't connect by mcp");
  });

  it("collects an MCP stream by day only, one row of totals a day", () => {
    const m = mcp();
    const daily = m.produces[0]!;
    const byPage = { ...daily, keys: ["day", "page"], joins: { day: "day" as const, page: "page" as const }, liveBy: ["day" as const, "page" as const], collect: { ...daily.collect!, by: ["day" as const, "page" as const] }, mcp: { ...daily.mcp!, keys: { day: "date", page: "url" } } };
    expect(issues({ ...m, produces: [byPage, ...m.produces.slice(1)] }).join()).toContain("collected by day only");
  });
});

describe("a pasted token that names its own account", () => {
  type Token = Extract<ConnectorManifestInput["connect"][number], { method: "token_fields" }>;
  /** A made-up connector on Cloudflare's shape: one key, nothing else pasted, sent as a Basic sign in. */
  const oneKey = (over: Partial<Token> = {}): ConnectorManifestInput => {
    const m = base();
    const method = m.connect[0] as Token;
    delete m.hooks.accounts;
    delete m.api.limits.source;
    const { account: _account, pick: _pick, ...rest } = method;
    return { ...m, connect: [{ ...rest, fields: method.fields.filter((f) => f.secret), auth: { field: "token", scheme: "Basic" }, ...over }] };
  };

  it("needs only its secret, sent with Bearer or Basic, and has no account field to type", () => {
    expect(issues(oneKey())).toEqual([]);
    expect(issues(oneKey({ auth: { field: "token", scheme: "Bearer" } }))).toEqual([]);
    expect(issues(oneKey({ auth: { field: "token", scheme: "Digest" as "Basic" } })).length).toBeGreaterThan(0);
    // Every call of a connector goes out one way, so a Basic key is its only way in.
    const both = oneKey();
    expect(issues({ ...both, connect: [both.connect[0]!, { ...(both.connect[0] as Token), auth: { field: "token", scheme: "Bearer" } }] }).join()).toContain("a Basic sign in is its connector's only way in");
    expect(pastedFieldsOf(parseManifest(oneKey()))).toMatchObject({ bearer: "token", account: null, fields: [{ key: "token" }] });
    expect(pastedFieldsOf(parseManifest(base()))).toMatchObject({ bearer: "token", account: "zoneId" });
  });

  it("refuses anything typed beside the secret, a list to pick from, and sharing across an organisation's brands", () => {
    const method = base().connect[0] as Token;
    expect(issues(oneKey({ fields: method.fields })).join()).toContain("zoneId is neither the account nor a secret");
    const picks = { ...oneKey({ pick: method.pick }), hooks: base().hooks };
    expect(issues(picks).join()).toContain("token_fields pick needs an account field");
    expect(issues({ ...oneKey(), api: base().api }).join()).toContain("a token that names its own account is never shared");
  });

  it("may say which plan includes the API, as its own check tells that refusal apart", () => {
    expect(issues({ ...oneKey(), planNeeded: "The made-up Team plan includes it." })).toEqual([]);
    const sc = clone(searchConsoleManifest);
    expect(issues({ ...sc, planNeeded: "The made-up Team plan includes it." }).join()).toContain("or one read with a pasted token");
  });

  it("reads money only beside a key named currency", () => {
    const stream = base().produces[0]!;
    const money = { ...stream, stream: "money", keys: ["day", "currency"], measures: ["mrr"], collect: undefined };
    const m = oneKey();
    delete m.hooks.collect;
    expect(issues({ ...m, produces: [JSON.parse(JSON.stringify(money))] })).toEqual([]);
    expect(issues({ ...m, produces: [JSON.parse(JSON.stringify({ ...money, keys: ["day"] }))] }).join()).toContain("a key named currency");
  });
});

describe("reads by month (CONNECTOR_MONTHS_ENABLED)", () => {
  const mcp = (): ConnectorManifestInput => JSON.parse(JSON.stringify(testMcpManifest)) as ConnectorManifestInput;
  /** The made-up MCP connector's daily stream, read by month instead. */
  const byMonth = (over: Record<string, unknown> = {}): ConnectorManifestInput => {
    const m = mcp();
    const daily = (m.produces as Array<Record<string, unknown>>)[0]!;
    delete daily.maxDays;
    delete daily.collect;
    delete (m.hooks as Record<string, unknown>).collect;
    Object.assign(daily, { liveBy: ["month"], ...over });
    return m;
  };

  it("caps a read by month at 13 whole months, beside the 93 days and 100 rows every read keeps", () => {
    expect(LIVE_LIMITS).toEqual({ maxDays: 93, maxMonths: 13, maxRows: 100, maxListRows: 500, maxBytes: 512 * 1024 });
    expect(LIVE_BY_JOINS.month).toBe("day");
    expect(issues(byMonth({ maxMonths: 13 }))).toEqual([]);
    expect(issues(byMonth({ maxMonths: 14 })).join(" ")).toMatch(/maxMonths/);
  });

  it("refuses maxMonths on a stream not read by month, and maxDays on one read only by month", () => {
    const daily = mcp();
    (daily.produces as Array<Record<string, unknown>>)[0]!.maxMonths = 12;
    expect(issues(daily)).toContain("produces.0: maxMonths is only for a stream read by month");
    expect(issues(byMonth({ maxDays: 92 }))).toContain("produces.0: a stream read only by month caps its months (maxMonths), not its days");
  });

  it("reads an MCP stream by month only, as its call names one grain", () => {
    expect(issues(byMonth({ liveBy: ["day", "month"] }))).toContain("produces.0: an mcp stream read by month is read by month only");
  });

  it("never collects by month: a collected day is one day's totals", () => {
    const m = base();
    const stream = (m.produces as Array<Record<string, unknown>>).find((p) => p.collect)!;
    (stream.collect as Record<string, unknown>).by = ["month"];
    expect(issues(m).join(" ")).toMatch(/collect\.by/);
  });

  it("leaves every connector but Stripe and ChartMogul reading exactly as before: no other stream groups by month", () => {
    for (const raw of MANIFESTS) {
      const m = parseManifest(raw);
      if (m.id === "stripe" || m.id === "chartmogul") continue;
      for (const p of m.produces) {
        expect(p.liveBy, `${m.id} ${p.stream}`).not.toContain("month");
        expect(p.maxMonths, `${m.id} ${p.stream}`).toBeUndefined();
      }
    }
  });
});

describe("files connectors (Google Drive and Slides)", () => {
  const drive = (): ConnectorManifestInput => clone(googleDriveManifest);
  const stream = () => clone(googleDriveManifest.produces[0]!);

  it("gives files, not numbers, and number connectors are unchanged", () => {
    expect(issues(drive())).toEqual([]);
    expect(givesFiles(parseManifest(drive()))).toBe(true);
    for (const m of MANIFESTS.filter((x) => (x as { id: string }).id !== "google-drive")) expect(givesFiles(parseManifest(m))).toBe(false);
  });

  it("refuses a files stream with measures, live groupings, caps, an mcp block or people in it", () => {
    expect(issues({ ...drive(), produces: [{ ...stream(), measures: ["clicks"] }] }).join()).toContain("only a numbers or events stream has measures");
    expect(issues({ ...drive(), produces: [{ ...stream(), liveBy: ["day"], joins: { file: "day" } }] }).join()).toContain("a files stream is never read live");
    expect(issues({ ...drive(), produces: [{ ...stream(), maxDays: 30 }] }).join()).toContain("no days or months to cap");
    // An MCP connector's stream reads its numbers through a tool: a files stream never does.
    const mcp = clone(testMcpManifest.produces.find((p) => p.mcp)!.mcp!);
    expect(issues({ ...drive(), produces: [{ ...stream(), mcp }] }).join()).toContain("a files stream has no mcp block");
    expect(issues({ ...drive(), produces: [{ ...stream(), personal: true }] }).join()).toContain("never about a person");
  });

  it("refuses a numbers use, a live or accounts hook, a shared connection, a pasted token or a numbers stream on a files connector", () => {
    expect(issues({ ...drive(), uses: ["files.pick", "vizzy.read"] }).join()).toContain("files uses only, not vizzy.read");
    expect(issues({ ...drive(), uses: [] }).join()).toContain("names its files uses");
    // A save comes with its write line, and a write line with a save.
    expect(issues({ ...drive(), uses: ["files.pick"] }).join()).toContain("files.save and a write line come together");
    expect(issues({ ...drive(), shares: drive().shares.filter((s) => s.direction !== "write") }).join()).toContain("files.save and a write line come together");
    // Saving comes with its words for while it is on, and only then.
    expect(issues({ ...drive(), whileOn: undefined }).join()).toContain("files.save comes with its words for while saving is on (whileOn.saving)");
    expect(issues({ ...drive(), whileOn: { knowledge: drive().whileOn!.knowledge } }).join()).toContain("files.save comes with its words for while saving is on (whileOn.saving)");
    const { summary: _summary, ...noSummary } = drive().whileOn!.saving!;
    expect(issues({ ...drive(), whileOn: { ...drive().whileOn, saving: noSummary } }).join()).toContain("whileOn.saving names its summary, asks, hosts and timeoutMs");
    expect(issues({ ...drive(), hooks: { live: "googleDrive.live" } }).join()).toContain("no live or collect hook");
    expect(issues({ ...drive(), hooks: { accounts: "googleDrive.accounts" } }).join()).toContain("not hooks.accounts");
    const shared = drive();
    shared.api.limits.source = { perMinute: 60, perHour: 1200, holds: "connection" };
    expect(issues(shared).join()).toContain("never shared");
    const cf = clone(cloudflareManifest);
    expect(issues({ ...drive(), connect: [...drive().connect, cf.connect[0]!] }).join()).toContain("oauth_pkce) only");
    const numbers = clone(cloudflareManifest.produces[0]!);
    expect(issues({ ...drive(), produces: [stream(), numbers] }).join()).toContain("files or numbers, not both");
  });

  it("takes what a feature shows while it is on only as read lines on its own scopes, its hosts with their timeout, and words no other feature sets", () => {
    const knowledge = () => drive().whileOn!.knowledge!;
    const line = () => clone(knowledge().shares![0]!);
    expect(issues({ ...drive(), whileOn: { ...drive().whileOn, knowledge: { ...knowledge(), shares: [{ ...line(), direction: "write" }] } } }).join()).toContain("whileOn.knowledge adds read lines only");
    expect(issues({ ...drive(), whileOn: { ...drive().whileOn, knowledge: { ...knowledge(), shares: [{ ...line(), needs: ["https://www.googleapis.com/auth/drive.readonly"] }] } } }).join()).toContain("which the connector doesn't ask for");
    expect(issues({ ...drive(), whileOn: { ...drive().whileOn, knowledge: { ...knowledge(), hosts: ["docs.googleapis.com"] } } }).join()).toContain("whileOn.knowledge names its hosts and their timeout together");
    // Two features that set the same words would read differently in each order: refused.
    expect(issues({ ...drive(), whileOn: { ...drive().whileOn, knowledge: { ...knowledge(), summary: "Pick files from your Drive." } } }).join()).toContain("whileOn.saving and whileOn.knowledge both set the summary");
    expect(issues({ ...drive(), whileOn: { ...drive().whileOn, knowledge: { ...knowledge(), unknown: true } } }).length).toBeGreaterThan(0);
    // Only a files connector shows more while a feature is on.
    expect(issues({ ...base(), whileOn: { knowledge: knowledge() } }).join()).toContain("only a files connector has whileOn");
  });

  it("keeps the files category and the asks line to files connectors, so a numbers manifest can't borrow them", () => {
    const sc = clone(searchConsoleManifest);
    expect(issues({ ...sc, category: "files" }).join()).toContain("only a files connector is in the files category");
    const ga4 = clone(ga4Manifest);
    const asks = ga4.connect.map((c) => (c.method === "oauth_pkce" ? { ...c, asks: "On Google's screen, allow YouGrow to change your analytics settings." } : c));
    expect(issues({ ...ga4, connect: asks }).join()).toContain("only a files connector says what Google's screen asks");
    expect(issues({ ...drive(), category: "search" }).join()).toContain("a files connector is in the files category");
    // A numbers stream turned into files on a numbers connector is refused too.
    const turned = { ...sc, produces: [{ ...sc.produces[0]!, shape: "files" as const, measures: [], liveBy: [], collect: undefined, joins: {} }] };
    expect(issues(turned).length).toBeGreaterThan(0);
  });

  it("refuses a files use, a write line or a missing live hook on a numbers connector, and a numbers stream with no grouping", () => {
    const m = base();
    expect(issues({ ...m, uses: [...m.uses, "files.pick"] }).join()).toContain("files.pick is for a files connector");
    expect(issues({ ...m, shares: [...m.shares, { what: "Pages", direction: "write", where: "Saved there.", needs: [] }] }).join()).toContain("only a files connector has a write line");
    expect(issues({ ...m, hooks: { accounts: m.hooks.accounts, collect: m.hooks.collect } }).join()).toContain("a numbers connector needs hooks.live");
    expect(issues({ ...m, produces: [{ ...m.produces[0]!, liveBy: [], collect: undefined }], hooks: { live: m.hooks.live, accounts: m.hooks.accounts } }).join()).toContain("at least one liveBy grouping");
  });

  it("keeps its words in house style", () => {
    for (const s of stringsIn(drive())) {
      expect(dashesIn(s), s).toEqual([]);
      expect(aiTellsIn(s), s).toEqual([]);
    }
  });
});

describe("records, events and reads for one id", () => {
  /** A made-up MCP connector with a list of its links, a link's totals and who opened a link. */
  const rooms = () => {
    const m = clone(testMcpManifest) as unknown as Record<string, unknown> & { produces: Array<Record<string, unknown>>; shares: Array<Record<string, unknown>> };
    m.produces = [
      {
        stream: "links",
        description: "Each made-up link.",
        shape: "records",
        keys: ["link", "url"],
        measures: [],
        joins: { link: "link" },
        lagDays: 0,
        personal: false,
        liveBy: ["link"],
        mcp: { tool: "links", fill: { limit: "limit" }, cursor: { arg: "cursor", next: "next", maxPages: 3 }, rows: "data", keys: { link: "id", url: "url" }, measures: {} },
      },
      {
        stream: "link_totals",
        description: "A made-up link's totals.",
        shape: "numbers",
        keys: ["link"],
        measures: ["cfVisits"],
        joins: { link: "link" },
        lagDays: 0,
        personal: false,
        liveBy: ["link"],
        liveFilters: ["id"],
        mcp: { tool: "totals", fill: { link_id: "id" }, oneRow: true, rows: "$", keys: { link: "link_id" }, measures: { cfVisits: "views" } },
      },
      {
        stream: "views",
        description: "Who opened a made-up link.",
        shape: "events",
        keys: ["view", "person", "at"],
        measures: ["cfVisits"],
        joins: { person: "person" },
        at: "at",
        lagDays: 0,
        personal: true,
        liveBy: ["person"],
        liveFilters: ["id"],
        mcp: {
          tool: "views",
          fill: { link_id: "id" },
          rows: "data",
          keys: { view: "id", person: "email", at: "viewed_at" },
          measures: {},
          detail: { tool: "view", arg: "view_id", from: "view", measures: { cfVisits: "seconds" }, latestPer: "person", max: 5 },
        },
      },
    ];
    m.shares = [...m.shares.slice(0, 1), { what: "Who opened each link", direction: "read", where: "Read live.", needs: [], personal: true }, ...m.shares.slice(1)];
    m.hooks = { live: "mcp.live" };
    return m;
  };
  const views = (m: ReturnType<typeof rooms>) => m.produces[2] as Record<string, unknown> & { mcp: Record<string, unknown> };

  it("parses records, an events stream about people and a read for one id", () => {
    expect(issues(rooms())).toEqual([]);
  });

  it("needs an events stream to name one person, its time key and to be personal, with its own shares line", () => {
    const noTime = rooms();
    delete views(noTime).at;
    expect(issues(noTime).join()).toContain("an events stream names its time key (at)");
    const notPersonal = rooms();
    views(notPersonal).personal = false;
    expect(issues(notPersonal).join()).toContain("a stream with a key that joins on person is personal");
    const nobody = rooms();
    views(nobody).joins = {};
    views(nobody).liveBy = ["link"];
    expect(issues(nobody).join()).toContain("an events stream has one key that joins on person");
    // A connector that collects can't name missing item codes: a day would be retried without a word.
    const collecting = clone(testMcpManifest) as unknown as { connect: Array<Record<string, unknown>> };
    collecting.connect[0]!.toolErrors = { code: "error.code", missing: ["not_found"] };
    expect(issues(collecting as never).join()).toContain("a connector that collects names no missing item codes");
    // A verify stream is one of the connector's own, read for the account with nothing else to fill.
    const dated = (testMcpManifest as unknown as { produces: Array<{ stream: string }> }).produces[0]!.stream;
    for (const stream of ["nowhere", dated]) {
      const proving = clone(testMcpManifest) as unknown as { connect: Array<{ verify: Record<string, unknown> }> };
      proving.connect[0]!.verify.stream = stream;
      expect(issues(proving as never).join(), stream).toContain("verify.stream names one of the connector's streams whose call takes no days, page or id");
    }
    // Nor role codes: a role refusal leaves health alone, so the day would be retried forever.
    collecting.connect[0]!.toolErrors = { code: "error.code", role: ["role_required"] };
    expect(issues(collecting as never).join()).toContain("a connector that collects names no role codes");
    // Nor used up reads: the same day would be asked for, and turned down, until the provider's next period.
    collecting.connect[0]!.toolErrors = { meta: "error_reason", quota: ["reads_used_up"] };
    expect(issues(collecting as never).join()).toContain("a connector that collects names no used up codes");
    // A refusal's reason is in the text, the result's _meta or a JSON-RPC error's data: any one will do, none won't.
    for (const place of ["code", "meta", "data"]) {
      collecting.connect[0]!.toolErrors = { [place]: "error_reason", token: ["invalid_key"] };
      expect(issues(collecting as never), place).toEqual([]);
    }
    collecting.connect[0]!.toolErrors = { token: ["invalid_key"] };
    expect(issues(collecting as never).join()).toContain("toolErrors says where a refusal names its reason");
    // A personal stream of any shape matches its people through a key that joins on person.
    const unmatched = rooms();
    unmatched.produces[0]!.personal = true;
    expect(issues(unmatched).join()).toContain("a personal stream has a key that joins on person");
    const unsaid = rooms();
    unsaid.shares = unsaid.shares.filter((s) => !s.personal);
    expect(issues(unsaid).join()).toContain("a personal stream and a personal shares line come together");
    const timeElsewhere = rooms();
    (timeElsewhere.produces[1] as Record<string, unknown>).at = "link";
    expect(issues(timeElsewhere).join()).toContain("only an events stream has a time key (at)");
  });

  it("keeps an id filter and the id fill together, and a records stream's numbers out", () => {
    const noFill = rooms();
    ((noFill.produces[1] as { mcp: { fill: Record<string, string> } }).mcp.fill) = {};
    expect(issues(noFill).join()).toContain("liveFilters id and an mcp fill of id come together");
    const noFilter = rooms();
    delete (noFilter.produces[1] as Record<string, unknown>).liveFilters;
    expect(issues(noFilter).join()).toContain("liveFilters id and an mcp fill of id come together");
    const counted = rooms();
    (counted.produces[0] as Record<string, unknown>).measures = ["cfVisits"];
    expect(issues(counted).join()).toContain("only a numbers or events stream has measures");
  });

  it("refuses a cursor beside more or a fixed argument, one row with pages, and a detail about keys it lacks", () => {
    const paged = rooms();
    const list = (paged.produces[0] as { mcp: Record<string, unknown> }).mcp;
    list.more = "has_more";
    expect(issues(paged).join()).toContain("a list in pages says it has more by its cursor, not more");
    const clash = rooms();
    (clash.produces[0] as { mcp: Record<string, unknown> }).mcp.args = { cursor: "x" };
    expect(issues(clash).join()).toContain("the cursor's argument is also fixed or filled");
    const tooMany = rooms();
    ((tooMany.produces[0] as { mcp: { cursor: { maxPages: number } } }).mcp.cursor.maxPages) = 11;
    expect(issues(tooMany).length).toBeGreaterThan(0);
    const oneRowPaged = rooms();
    (oneRowPaged.produces[1] as { mcp: Record<string, unknown> }).mcp.more = "more";
    expect(issues(oneRowPaged).join()).toContain("a stream read as one row has no pages");
    const oneRowWithout = rooms();
    (oneRowWithout.produces[1] as { mcp: Record<string, unknown> }).mcp.without = "parent_id";
    expect(issues(oneRowWithout).join()).toContain("a stream read as one row leaves no row out (without)");
    const badFrom = rooms();
    (views(badFrom).mcp.detail as Record<string, unknown>).from = "nowhere";
    expect(issues(badFrom).join()).toContain("detail.from must be one of the stream's keys");
    const twice = rooms();
    views(twice).mcp.measures = { cfVisits: "seconds" };
    expect(issues(twice).join()).toContain("cfVisits is read from both the list and the detail call");
  });

  it("takes a beta line as one plain line of at most 160 characters", () => {
    expect(issues({ ...base(), beta: "It was built from the made-up vendor's docs and not yet tried with a real account." })).toEqual([]);
    expect(issues({ ...base(), beta: "Two\nlines" }).join()).toContain("one plain line");
    expect(issues({ ...base(), beta: `${"x".repeat(159)}.` })).toEqual([]);
    expect(issues({ ...base(), beta: `${"x".repeat(160)}.` }).join()).toContain("160");
    expect(issues({ ...base(), beta: "  " })).not.toEqual([]);
    expect(issues({ ...base(), beta: "Built from its docs" }).join()).toContain("ends with a full stop");
    expect(issues({ ...base(), beta: "Not tried yet?" }).join()).toContain("ends with a full stop");
  });

  it("needs plan words with a tool that refuses for the plan, and only then", () => {
    const m = rooms() as unknown as Record<string, unknown> & { connect: Array<Record<string, unknown>> };
    m.connect[0]!.toolErrors = { code: "error.code", plan: ["plan_restriction"] };
    expect(issues(m).join()).toContain("says which plan includes the API (planNeeded)");
    m.planNeeded = "The made-up Team plan includes it.";
    expect(issues(m)).toEqual([]);
    delete m.connect[0]!.toolErrors;
    expect(issues(m).join()).toContain("planNeeded is for a connector whose tools refuse for the plan");
  });

  it("lets an MCP verify name no account, so the connector's id stands for it", () => {
    const m = rooms() as unknown as Record<string, unknown> & { connect: Array<{ verify: Record<string, unknown> }> };
    delete m.connect[0]!.verify.account;
    expect(issues(m)).toEqual([]);
  });
});

describe("a connector that finds investors (firms, ADR-0051)", () => {
  type Loose = { produces: Array<Record<string, unknown> & { find: Record<string, unknown> & { filters: Record<string, unknown>; firm: Record<string, unknown> } }>; connect: Array<{ verify: Record<string, unknown> }>; hooks: Record<string, unknown>; uses: string[] };
  const firms = () => clone(testFirmsManifest) as unknown as Loose;
  const withStream = (change: (p: Loose["produces"][number]) => void) => {
    const m = firms();
    change(m.produces[0]!);
    return issues(m).join();
  };

  it("parses with one firms stream, its find block and the engine's find hook", () => {
    expect(issues(firms())).toEqual([]);
    const m = parseManifest(testFirmsManifest);
    expect(givesFirms(m)).toBe(true);
    expect(givesFiles(m)).toBe(false);
    expect(firmsStreamOf(m)?.find.tool).toBe("find_funds");
    expect(firmsStreamOf(parseManifest(testMcpManifest))).toBeNull();
    // No days, and at most as many rows as one search gives.
    expect(takesDaysOf(m.produces[0]!)).toBe(false);
    expect(rowsCapOf(m.produces[0]!)).toBe(10);
  });

  it("is never collected, read live by day, read as numbers or about people", () => {
    expect(withStream((p) => (p.collect = { by: ["day"], rowsPerDay: 10, keepDays: 30, where: "Kept.", lag: "Later." }))).toContain("only a numbers stream is collected");
    expect(withStream((p) => (p.liveBy = ["day"]))).toContain("a firms stream is never read live");
    expect(withStream((p) => (p.measures = ["cfVisits"]))).toContain("only a numbers or events stream has measures");
    expect(withStream((p) => (p.personal = true))).toContain("never about a person");
    expect(withStream((p) => (p.maxDays = 30))).toContain("no days or months to cap");
    expect(withStream((p) => (p.mcp = clone(testMcpManifest.produces[0]!.mcp)))).toContain("a firms stream has no mcp block");
    expect(withStream((p) => delete (p as Record<string, unknown>).find)).toContain("asked through a find block");
    expect(withStream((p) => (p.joins = {}))).toContain("a firm joins on company, by its website");
    expect(withStream((p) => (p.keys = ["name", "website", "partner"]))).toContain("the firm's name and website");
    // And a stream of numbers has no find block.
    const numbers = clone(testMcpManifest) as unknown as { produces: Array<Record<string, unknown>> };
    numbers.produces[0]!.find = clone(testFirmsManifest.produces[0]!.find);
    expect(issues(numbers).join()).toContain("only a firms stream has a find block");
  });

  it("takes only the filters every tool shares, each with its own argument", () => {
    expect(withStream((p) => (p.find.filters.cheque = { arg: "query.cheque" }))).toContain("Unrecognized key");
    expect(withStream((p) => (p.find.filters = {}))).toContain("at least one filter");
    expect(withStream((p) => (p.find.filters.country = { arg: "query.area" }))).toContain("an argument is given twice");
    expect(withStream((p) => (p.find.filters.country = { arg: "query" }))).toContain("both a value and holds another");
    expect(withStream((p) => (p.find.filters.region = { arg: "query.area", choices: [{ value: "Nordics", label: "Nordics" }, { value: "Nordics", label: "North" }] }))).toContain("a choice is listed twice");
    expect(withStream((p) => (p.find.limit = { arg: "query.take", max: 500 }))).not.toBe("");
    // What a row's values are shown by has to be there.
    expect(withStream((p) => delete p.find.filters.sector)).toContain("firm.sectors is shown by the words of the sector filter");
    expect(withStream((p) => delete p.find.filters.stage)).toContain("firm.stages is shown by the words of the stage filter");
    expect(withStream((p) => delete p.find.sizeKinds)).toContain("firm.sizeKind comes with the words for its values");
    expect(withStream((p) => delete p.find.firm.closeKind)).toContain("firm.closeKind comes with the words for its values");
  });

  it("gives firms and nothing else: one stream, one use and one hook", () => {
    const more = firms();
    more.produces.push(clone(testMcpManifest.produces[2]!) as never);
    expect(issues(more).join()).toContain("has one firms stream, and nothing else");
    const chatty = firms();
    chatty.uses = ["investors.find", "vizzy.read"];
    expect(issues(chatty).join()).toContain("has the use investors.find, and only that");
    const live = firms();
    live.hooks = { live: "mcp.live", find: "mcp.find" };
    expect(issues(live).join()).toContain("no live, collect or accounts hook");
    const none = firms();
    none.hooks = {};
    expect(issues(none).join()).toContain("asked with mcp.find");
    // The use and the hook belong to a connector that lists firms.
    const numbers = clone(testMcpManifest) as unknown as { uses: string[]; hooks: Record<string, unknown> };
    numbers.uses = ["vizzy.read", "investors.find"];
    numbers.hooks.find = "mcp.find";
    expect(issues(numbers).join()).toContain("investors.find is for a connector that lists firms");
    expect(issues(numbers).join()).toContain("hooks.find is for a connector that lists firms");
  });

  it("refuses a kind of key in plain words, and reads the kind again before each search", () => {
    const both = firms();
    (both.connect[0]!.verify.keyKind as { allow: string[] }).allow.push("metered");
    expect(issues(both).join()).toContain("a kind of key is both taken and refused");
    expect(withStream((p) => delete p.find.usage)).toContain("reads it before each search");
    expect(withStream((p) => ((p.find.usage as { tool: string }).tool = "another_tool"))).toContain("reads it before each search");
  });
});
