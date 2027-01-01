import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { NO_AGENT_GRANT } from "./agentApi";
import { BETA_HELP, connectedDataHelp, connectorHelp, filesGrantsLine, GRANTS_HELP, PEOPLE_ONLY, SHARE_ACCESS_HELP, SIGN_IN_HELP, switchOnly, TROUBLESHOOTING_QUOTES, VIZZY_HELP } from "./helpText";
import { parseManifest } from "./manifest";
import { cloudflareManifest } from "./manifests/cloudflare";
import { ga4Manifest } from "./manifests/ga4";
import { searchConsoleManifest } from "./manifests/searchConsole";
import { CONNECTOR_ERRORS, SIGNIN_REASONS } from "./messages";
import { allConnectors } from "./registry";

function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value && typeof value === "object") for (const v of Object.values(value)) stringsIn(v, out);
  return out;
}

describe("the connected data help words", () => {
  it("covers every connector the build knows, whatever its switch says", () => {
    expect(connectedDataHelp().connectors.map((c) => c.id)).toEqual(allConnectors().map((m) => m.id));
    // What the Beta tag means shows only while a connector is in beta (Papermark is today).
    expect(connectedDataHelp().betaNote).toBe(BETA_HELP);
    expect(connectedDataHelp([parseManifest(cloudflareManifest)]).betaNote).toBeNull();
  });

  it("takes Cloudflare's token steps, permission, numbers and disconnect from its manifest", () => {
    const m = parseManifest(cloudflareManifest);
    const help = connectorHelp(m);
    expect(help.token?.permissions).toEqual(["Zone Read", "Zone Analytics Read", "Account Analytics Read"]);
    expect(help.token?.steps).toEqual(m.connect[0]!.method === "token_fields" ? m.connect[0]!.steps : []);
    expect(help.token?.link).toMatch(/^https:\/\/dash\.cloudflare\.com\/profile\/api-tokens\?/);
    expect(help.numbers.map((n) => n.name)).toEqual(["Cloudflare requests", "Cloudflare page views", "Cloudflare visits", "Cloudflare unique visitors"]);
    expect(help.days).toEqual(["Days are whole days in UTC, ending yesterday. Set Cloudflare's dashboard to UTC to compare them with its Traffic tab."]);
    expect(help.shares.map((s) => s.direction)).toEqual(["Read only", "Read only", "Read only", "Never"]);
    expect(help.shares[2]).toEqual({ what: "Your account's analytics", detail: null, direction: "Read only", where: "Asked for now so later features don't need a new token. Nothing is read with it today." });
    expect(help.token?.fields.map((f) => f.label)).toEqual(["API token", "Zone ID"]);
    expect(help.lag).toBe("A day's numbers are final the next day.");
    expect(help.disconnect).toContain("delete it in Cloudflare");
  });

  it("calls a pasted token that names its own account a key, and says so of its account", () => {
    const m = JSON.parse(JSON.stringify(cloudflareManifest));
    const method = m.connect[0];
    delete method.account;
    delete method.pick;
    delete m.hooks.accounts;
    delete m.api.limits.source;
    method.fields = method.fields.filter((f: { secret: boolean }) => f.secret);
    expect(connectorHelp(parseManifest(m)).token).toMatchObject({ kind: "key", namesAccount: true, pick: null, keyKind: null });
    expect(connectorHelp(parseManifest(cloudflareManifest)).token).toMatchObject({ kind: "token", namesAccount: false });
  });

  it("takes Search Console's sign in, what it reads, its numbers and its lag from its manifest", () => {
    const help = connectorHelp(parseManifest(searchConsoleManifest));
    expect(help.token).toBeNull();
    expect(help.signIn?.steps[0]).toBe("Open Google Search Console under Settings › Connections › Browse, then press Sign in with Google.");
    expect(help.signIn?.steps.at(-1)).toContain("pick which site or property");
    expect(help.signIn?.reads).toEqual(["Search numbers for the site you pick", "The sites your Google account, or the address you share with, can see in Search Console"]);
    expect(help.numbers.map((n) => n.name)).toEqual(["Search clicks", "Search impressions", "Search click rate", "Average search position"]);
    expect(help.lag).toBe("A day's numbers are final about 3 days later.");
    expect(help.days[0]).toContain("the same days as Search Console's own report");
    expect(connectorHelp(parseManifest(cloudflareManifest)).signIn).toBeNull();
  });

  it("takes share access's role and steps from each manifest, and Google Analytics' numbers and lag", () => {
    const sc = connectorHelp(parseManifest(searchConsoleManifest));
    expect(sc.share?.role).toBe("Restricted");
    expect(sc.share?.steps[0]).toBe(
      "Open Google Search Console under Settings › Connections › Browse, then press Make the address under Share access. YouGrow shows a Google address made for this one connection.",
    );
    expect(sc.share?.steps.at(-1)).toBe("Back in YouGrow, press Check access, then pick the site.");
    const ga = connectorHelp(parseManifest(ga4Manifest));
    expect(ga.share?.role).toBe("Viewer");
    expect(ga.share?.steps.join(" ")).toContain("Property access management");
    expect(ga.signIn?.reads).toEqual(ga.share?.reads);
    expect(ga.numbers.map((n) => n.name)).toEqual(["Analytics sessions", "Analytics active users", "Analytics views", "Analytics key events"]);
    expect(ga.lag).toBe("A day's numbers are final about 2 days later.");
    expect(connectorHelp(parseManifest(cloudflareManifest)).share).toBeNull();
  });

  it("says a line waits for its own switch, and no other line does", () => {
    const m = parseManifest(ga4Manifest);
    const ga = connectorHelp(m);
    const line = ga.shares.find((s) => s.what.startsWith("How often an action"))!;
    expect(line).toMatchObject({ direction: "Read only" });
    expect(line.where).toBe(`${m.shares.find((s) => s.stream)!.where} ${switchOnly("CONNECTOR_GA4_ACTIONS_ENABLED")}`);
    expect(line.where).toContain("Only once whoever runs your copy turns it on (CONNECTOR_GA4_ACTIONS_ENABLED).");
    expect(ga.shares.filter((s) => s !== line).map((s) => s.where)).toEqual(m.shares.filter((s) => !s.stream).map((s) => s.where));
    // A line about people keeps its own words.
    const people = connectedDataHelp().connectors.flatMap((c) => c.shares).filter((s) => s.where.endsWith(PEOPLE_ONLY));
    expect(people.length).toBeGreaterThan(0);
    expect(people.every((s) => !s.where.includes("turns it on ("))).toBe(true);
  });

  it("says what share access keeps, what Disconnect leaves on the property, and quotes its messages", () => {
    const help = connectedDataHelp();
    expect(help.share).toBe(SHARE_ACCESS_HELP);
    expect(help.share.disconnect).toContain("does no harm");
    expect(help.share.hidden).toContain("CONNECTORS_IDENTITIES_PROJECT");
    expect(help.troubleshooting).toBe(TROUBLESHOOTING_QUOTES);
    expect(help.troubleshooting.shareNotVisible).toBe(CONNECTOR_ERRORS.share_not_visible);
    expect(help.troubleshooting.shareNotVisible).toMatch(/^We can't see your property yet\./);
    expect(help.troubleshooting.shareQuota).toContain("Sign in with Google instead");
    expect(help.troubleshooting.shareWorkspace).toContain("Google Workspace admin");
    expect(help.vizzy).toBe(VIZZY_HELP);
    expect(help.vizzy.join(" ")).toContain("only when an admin allows Vizzy to read it");
  });

  it("says Google's 100 sign in limit, the 7 day testing limit, how to remove access and what Disconnect leaves", () => {
    const help = connectedDataHelp();
    expect(help.signIn).toBe(SIGN_IN_HELP);
    expect(help.signIn.limit).toContain("at most 100 sign ins for one Google account");
    expect(help.signIn.testing).toContain("7 days");
    expect(help.signIn.removeAccess).toContain("myaccount.google.com/permissions");
    expect(help.signIn.disconnect).toContain("leaves the access in your Google account");
    expect(help.signIn.message).toContain("Reconnect");
    expect(help.signInReasons).toBe(SIGNIN_REASONS);
    expect(Object.keys(help.signInReasons)).toEqual(expect.arrayContaining(["wrong_browser", "wrong_admin", "state_used", "state_expired", "scope_not_granted"]));
  });

  it("explains every health state and quotes every message", () => {
    const help = connectedDataHelp();
    for (const state of help.healthOrder) expect(help.health[state], state).toBeTruthy();
    expect(Object.keys(help.messages).length).toBeGreaterThan(10);
    // The five rules for every connection, then the exception for a files connector this build knows.
    expect(help.grants.length).toBe(6);
    expect(help.grants.slice(0, 5)).toEqual([...GRANTS_HELP]);
    expect(help.grants[5]).toBe(filesGrantsLine(["Google Drive and Slides"]));
    // A build with no files connector has no exception.
    expect(connectedDataHelp([parseManifest(cloudflareManifest), parseManifest(searchConsoleManifest)]).grants).toEqual(GRANTS_HELP);
  });

  it("sends people to the screens by their real names, never to a Connected data screen", () => {
    // Connected data names the feature and the help page; the screens are Settings › Connections › Browse and Connected.
    const where = /\b(?:in|from|on) Connected data\b/;
    for (const text of [...stringsIn(connectedDataHelp()), NO_AGENT_GRANT]) expect(text, text).not.toMatch(where);
    expect(SIGNIN_REASONS.bad_state).toContain("Start again from Settings › Connections › Browse.");
    expect(SIGNIN_REASONS.wrong_admin).toContain("Start your own from Settings › Connections › Browse.");
    expect(VIZZY_HELP.join(" ")).toContain("on the connection in Settings › Connections › Connected");
    expect(NO_AGENT_GRANT).toContain("on the connection in Settings › Connections › Connected");
  });

  it("writes in house style", () => {
    for (const text of stringsIn(connectedDataHelp()).filter((s) => !s.startsWith("https://"))) {
      expect(dashesIn(text), text).toEqual([]);
      expect(aiTellsIn(text), text).toEqual([]);
    }
  });
});

describe("where the help words can run", () => {
  // The How to drawer renders the Connected data page in the browser, so everything helpText.ts
  // imports, all the way down, must be pure: no store, provider, Google client or Node module.
  const SRC = join(process.cwd(), "src");
  const FORBIDDEN = [/^node:/, /^@\/lib\/tenant/, /^@\/lib\/auth/, /google-auth-library/, /firebase/, /\/(registry|service|safeFetch|shareAccess|google|tokenKeeper|vault|live)$/];

  function importsOf(file: string): string[] {
    const src = readFileSync(file, "utf8");
    return [...src.matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)";/gms)].map((m) => m[1]!);
  }

  function resolveFile(from: string, spec: string): string | null {
    if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
    const base = spec.startsWith("@/") ? join(SRC, spec.slice(2)) : resolve(dirname(from), spec);
    for (const f of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
      try {
        readFileSync(f);
        return f;
      } catch {
        // try the next
      }
    }
    return null;
  }

  it("imports only pure modules, all the way down", () => {
    const seen = new Set<string>();
    const queue = [join(SRC, "lib", "connectors", "helpText.ts")];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const spec of importsOf(file)) {
        expect(FORBIDDEN.some((re) => re.test(spec)), `${file.slice(SRC.length)} imports ${spec}`).toBe(false);
        const next = resolveFile(file, spec);
        if (next) queue.push(next);
      }
    }
    expect([...seen].some((f) => f.endsWith("catalog.ts"))).toBe(true);
  });
});
