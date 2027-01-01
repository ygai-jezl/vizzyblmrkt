import { base44AppId } from "@/lib/connect/builtWith";
import { builderKeyOff } from "@/lib/connect/builders/on";
import { isBase44McpEnabled } from "@/lib/connect/flags";
import { serveMcp, type McpServerTool } from "@/lib/connectors/mcp/server";
import { lookOriginFrom } from "@/lib/looks/view";
import { inputSchemaOf } from "@/lib/work/keyTools";
import { closedDoorMcp, keyAccessOf, openKeyCall, signInProbe, type WorkKeyHttpDeps } from "@/lib/work/keys/http";
import { noteWorkKeyUse } from "@/lib/work/keys/auth";
import { KEY_CALL_MESSAGES, type KeyCallRefusal } from "@/lib/work/keys/words";
import { HOSTING_INSTRUCTIONS } from "../built/words";
import { isSitesMcpEnabled } from "../flags";
import { hostsFor, productsBuilderFor, runSitesTool, sitesToolsFor, type SitesAnswer, type SitesCall, type SitesDeps, type SitesTool } from "./tools";
import { SERVER_TOOLS } from "./catalog";
import { PRODUCTS_FOR, SITES_CALL_WORDS, SITES_INSTRUCTIONS } from "./words";

/**
 * POST /api/mcp/sites: YouGrow's Sites server for an AI editor (slice 4, SITES_MCP_ENABLED), in
 * front of the Sites tools. Streamable HTTP, stateless, JSON answers only, through the one MCP
 * engine (src/lib/connectors/mcp/server.ts). GET and DELETE answer 405, or 401 with no
 * Authorization header while apps may sign in to it (website builder 9, MCP_SIGN_IN_ENABLED).
 *
 * The gate is Work's (src/lib/work/keys/http.ts, openKeyCall) with Sites as the need: the origin
 * check, the body cap, the key read live, then the same per key and per organisation limits as
 * Work's server, counted together, then a key with Sites ticked. A sound key without Sites gets a
 * quiet answer, no tools and the no_sites words (closedDoorMcp). The brand and the
 * person come from the key, never from the request (an X-Base44-App-Id header is read as a hint
 * for linking a Base44 app, never for access). An app that signed in sends a token for Sites in
 * place of a key, and acts through its connection as a key would. Every call writes one log line,
 * sites_key_call, with the key id, the organisation, the tool, the status, how it came (`via`) and
 * the time taken.
 */

export interface SitesMcpDeps extends WorkKeyHttpDeps, SitesDeps {
  /** The tools (tests pass their own). */
  tools?: readonly SitesTool[];
}

const SERVER_INFO = { name: "YouGrow Sites", title: "YouGrow Sites", version: "1.0.0" };
const NO_STORE = { "cache-control": "no-store" };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...NO_STORE, ...headers } });
}

const said = (error: KeyCallRefusal, status: number) => json(status, { error, message: KEY_CALL_MESSAGES[error] });

function logCall(deps: SitesMcpDeps, line: { keyId: string | null; organisationId: string | null; tool: string | null; status: number; started: number; via?: "key" | "sign_in" }): void {
  const out = { severity: "INFO", message: "[sites_mcp] call", event: "sites_key_call", keyId: line.keyId, organisationId: line.organisationId, tool: line.tool, status: line.status, ...(line.via ? { via: line.via } : {}), ms: Date.now() - line.started };
  (deps.log ?? ((l) => console.info(JSON.stringify(l))))(out);
}

function asMcpTool(t: SitesTool): McpServerTool {
  return {
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: inputSchemaOf(t),
    annotations: { title: t.title, readOnlyHint: t.kind === "read", destructiveHint: false, openWorldHint: t.name === "connect_page" },
  };
}

function failed(tool: string, err: unknown): SitesAnswer {
  console.error(JSON.stringify({ severity: "ERROR", message: "[sites_mcp] tool failed", tool, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  return { ok: false, status: 500, error: "internal", message: SITES_CALL_WORDS.failed };
}

function refusalText(r: Extract<SitesAnswer, { ok: false }>): string {
  return r.issues?.length ? `${r.message} ${r.issues.join("; ")}.` : r.message;
}

export async function handleSitesMcp(req: Request, deps: SitesMcpDeps = {}): Promise<Response> {
  const started = Date.now();
  if (!isSitesMcpEnabled()) return said("sites_off", 404);
  const tools = deps.tools ?? SERVER_TOOLS;
  if (req.method !== "POST") {
    const probe = signInProbe(req, "sites");
    if (probe) return probe;
    const a = await serveMcp({ method: req.method, header: () => null, body: "" }, { serverInfo: SERVER_INFO, instructions: "", tools: () => [], call: async () => ({ unknown: true }) });
    return json(a.status, a.body, a.headers);
  }
  const opened = await openKeyCall(req, deps, { readBody: true, need: "sites", signIn: "sites" });
  if (!opened.ok) {
    if (opened.closed) {
      const c = await closedDoorMcp(req, opened.closed.body, SERVER_INFO, opened.closed.why);
      logCall(deps, { keyId: opened.keyId, organisationId: opened.organisationId, tool: c.rpcMethod, status: c.response.status, started });
      return c.response;
    }
    logCall(deps, { keyId: opened.keyId, organisationId: opened.organisationId, tool: null, status: opened.response.status, started });
    return opened.response;
  }
  const { key, brand, ctx, body, organisationId, via } = opened;
  // A key made for an app builder does nothing here while that builder's AI is off: a quiet answer with no
  // tools, as for a key without Sites, so turning the switch off stops that builder's AI everywhere at once.
  const off = builderKeyOff(key);
  if (off) {
    const c = await closedDoorMcp(req, body, SERVER_INFO, off);
    logCall(deps, { keyId: key.id, organisationId, tool: c.rpcMethod, status: c.response.status, started });
    return c.response;
  }
  const call: SitesCall = { key, brand, ctx, origin: lookOriginFrom(req.headers), deps, access: keyAccessOf(key, brand, deps) };
  // A hint only (SitesCall.base44AppId): anyone can send the header.
  if (isBase44McpEnabled()) call.base44AppId = base44AppId(req.headers.get("x-base44-app-id"));
  const builder = productsBuilderFor(call);
  const products = builder ? PRODUCTS_FOR[builder] : undefined;
  let used: string | null = null;
  const a = await serveMcp(
    { method: req.method, header: (n) => req.headers.get(n), body },
    {
      serverInfo: SERVER_INFO,
      instructions: [
        SITES_INSTRUCTIONS,
        ...(hostsFor(call) ? [HOSTING_INSTRUCTIONS] : []),
        ...(products ? [products.instructions] : []),
        // Why the tool that proposes isn't among its tools: the person chose Read only, or the brand's plan only reads now.
        ...(products?.words.readOnly && (await call.access()) !== "write" ? [products.words.readOnly] : []),
      ].join(" "),
      tools: async () => {
        try {
          return (await sitesToolsFor(call, tools)).map(asMcpTool);
        } catch (err) {
          console.error(JSON.stringify({ severity: "ERROR", message: "[sites_mcp] tools/list failed", keyId: key.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
          throw err;
        }
      },
      call: async (name, args) => {
        let r: SitesAnswer | null;
        try {
          r = await runSitesTool(call, tools, name, args);
        } catch (err) {
          r = failed(name, err);
        }
        if (r === null) return { unknown: true };
        used = name;
        return r.ok ? { ok: true, value: r.value } : { ok: false, message: refusalText(r) };
      },
    },
  );
  // The tool names differ from Work's, so the keys page's last tool says which server it was.
  if (used) await noteWorkKeyUse(key, used, deps);
  logCall(deps, { keyId: key.id, organisationId, tool: a.tool ?? a.rpcMethod, status: a.status, started, via });
  return a.body === null ? new Response(null, { status: a.status, headers: a.headers }) : json(a.status, a.body, a.headers);
}
