import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Every route a Work key opens (K's Work slice) goes through the key's one gate
// (src/lib/work/keys/http.ts) and nothing else: no session, no tenant, and no tenant, brand,
// region or role from the request. The MCP route is handleWorkMcp; each REST read is
// handleWorkRead with a read tool, and the only REST writes are the hook's session events and
// transcript parts. The Sites server (slice 4) is handleSitesMcp, which opens the key through the
// same gate with Sites as the need.
const ROOTS = [join(process.cwd(), "src", "app", "api", "mcp"), join(process.cwd(), "src", "app", "api", "v2", "work")];

function routeFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) routeFiles(p, out);
    else if (name === "route.ts") out.push(p);
  }
  return out;
}

// A transcript's parts come with transcripts, and their own door.
const TRANSCRIPT = `${sep}transcript${sep}`;
const EVENTS = `${sep}sessions${sep}events${sep}`;

describe("the routes a Work key opens", () => {
  const files = ROOTS.flatMap((r) => routeFiles(r)).filter((f) => !f.includes(TRANSCRIPT));

  it("are all found: the two MCP servers, the 7 reads and the hook's door", () => {
    expect(files.map((f) => relative(process.cwd(), f).split(sep).join("/")).sort()).toEqual([
      "src/app/api/mcp/sites/route.ts",
      "src/app/api/mcp/work/route.ts",
      "src/app/api/v2/work/decisions/route.ts",
      "src/app/api/v2/work/log/route.ts",
      "src/app/api/v2/work/me/route.ts",
      "src/app/api/v2/work/sessions/[id]/route.ts",
      "src/app/api/v2/work/sessions/events/route.ts",
      "src/app/api/v2/work/tasks/[ref]/plans/[step]/route.ts",
      "src/app/api/v2/work/tasks/[ref]/route.ts",
      "src/app/api/v2/work/tasks/route.ts",
    ]);
  });

  it.each(files.map((f) => [relative(process.cwd(), f), f]))("%s goes through the key's gate only", (_name, file) => {
    const src = readFileSync(file, "utf8");
    const sites = file.includes(`${sep}mcp${sep}sites${sep}`);
    expect(src).toContain(sites ? 'from "@/lib/sites/mcp/server"' : 'from "@/lib/work/keys/http"');
    expect(src).toContain('export const runtime = "nodejs"');
    for (const banned of ["@/lib/auth/session", "@/lib/tenant", "getAdminContext", "x-tenant", "tenantId", "region"]) expect(src).not.toContain(banned);
    const handlers = [...src.matchAll(/export async function (GET|POST|PUT|PATCH|DELETE)\(/g)].map((m) => m[1]);
    if (sites) {
      expect(handlers.sort()).toEqual(["DELETE", "GET", "POST"]);
      expect(src.match(/return handleSitesMcp\(req\);/g)).toHaveLength(3);
      // Behind it, the key's own gate with Sites as the need, and nothing read from the request but the key and the address.
      const server = readFileSync(join(process.cwd(), "src", "lib", "sites", "mcp", "server.ts"), "utf8");
      // A sign in token (website builder 9) is taken for Sites only.
      expect(server).toContain('openKeyCall(req, deps, { readBody: true, need: "sites", signIn: "sites" })');
      for (const banned of ["@/lib/auth/session", "getAdminContext", "x-tenant", "tenantId"]) expect(server).not.toContain(banned);
    } else if (file.includes(`${sep}mcp${sep}`)) {
      expect(handlers.sort()).toEqual(["DELETE", "GET", "POST"]);
      expect(src.match(/return handleWorkMcp\(req\);/g)).toHaveLength(3);
      // Of Work's doors only the MCP server takes a sign in token (website builder 9): the REST reads and the hook take keys only.
      const http = readFileSync(join(process.cwd(), "src", "lib", "work", "keys", "http.ts"), "utf8");
      expect(http.match(/signIn: true/g)).toHaveLength(1);
      expect(http).toContain("session: sent && MCP_SESSION_ID.test(sent) ? sent : null, signIn: true });");
    } else if (file.includes(EVENTS)) {
      // The hook's door: session events and nothing else.
      expect(handlers).toEqual(["POST"]);
      expect(src).toContain("return handleWorkSessionEvent(req);");
    } else {
      // Reads only: no other REST write route.
      expect(handlers).toEqual(["GET"]);
      expect(src).toMatch(/return handleWorkRead\(req, "(whoami|list_tasks|get_task|get_plan|get_log|list_decisions|get_session)"/);
    }
  });
});
