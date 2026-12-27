import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MCP_SERVER_VERSIONS } from "@/lib/connectors/mcp/server";
import { GATE_STATES } from "@/lib/work/buildGate";
import { AGENT_STEPS, SESSION_STEPS, SESSION_STEPS_INTRO } from "@/lib/work/agentGuide";
import { inputSchemaOf, KEY_READ_TOOLS, KEY_TOOLS, keyToolsNow } from "@/lib/work/keyTools";
import { KEY_CALL_MESSAGES, KEY_NOTE, KEY_NOTE_DELIVERY, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { invalidInput, refuse } from "@/lib/work/result";
import { WORK_MESSAGES, type WorkRefusal } from "@/lib/work/words";
import { REMOVED_KINDS, removedLabel } from "@/lib/work/sessions/scan";
import { HOOK_EVENT_ROWS, HOOK_ROUTES, nextExamples, WORK_GATE_ERRORS, WORK_REST_READS, WORK_RULE_ERRORS, WORK_SKILL_PATH, WORK_STATUS_WORDS, WORK_TOOL_ERRORS } from "./workDocs";

// Work for coding agents (K's Work slice): what /developers/work and the OpenAPI spec say about
// Work keys has to be what the routes and the code do.

const ROOT = process.cwd();
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const routeFile = (path: string) => `src/app${path.replace(/\{(\w+)\}/g, "[$1]")}/route.ts`;

describe("the REST reads the docs list", () => {
  it("are exactly the key's read tools, once each", () => {
    expect(WORK_REST_READS.map((r) => r.tool).sort()).toEqual([...KEY_READ_TOOLS].sort());
  });

  it("are each served by a route that runs that tool with the query it lists", () => {
    for (const r of WORK_REST_READS) {
      const file = routeFile(r.path);
      expect(existsSync(join(ROOT, file)), file).toBe(true);
      const src = read(file);
      expect(src, file).toMatch(/export\s+async\s+function\s+GET\b/);
      expect(src, file).toContain(`handleWorkRead(req, "${r.tool}"`);
      // Every query name the route reads, from its queryArgs lists.
      const named = [...src.matchAll(/(?:text|flags|numbers|lists):\s*\[([^\]]*)\]/g)].flatMap((m) => [...m[1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!));
      expect(named.sort(), file).toEqual([...r.query].sort());
      for (const p of r.pathParams) expect(src, `${file}: ${p}`).toMatch(new RegExp(`\\b${p}: string`));
    }
  });

  it("take only the tool's own arguments", () => {
    for (const r of WORK_REST_READS) {
      const tool = KEY_TOOLS.find((t) => t.name === r.tool)!;
      const props = Object.keys((inputSchemaOf(tool).properties ?? {}) as object).sort();
      expect([...r.pathParams, ...r.query].sort(), r.tool).toEqual(props);
    }
  });

  it("refuse only with codes the docs list", () => {
    const codes = new Set(WORK_TOOL_ERRORS.map((e) => e.code));
    for (const r of WORK_REST_READS) for (const c of r.refusals) expect(codes.has(c), `${r.tool}: ${c}`).toBe(true);
  });
});

describe("what next says", () => {
  it("has an example for every state of the gate, in the gate's order, in plain words for any repo", () => {
    const examples = nextExamples();
    expect(examples.map((e) => e.state)).toEqual([...GATE_STATES]);
    for (const e of examples) {
      expect(e.words, e.state).not.toMatch(/undefined|null|NaN|\bv\b/);
      expect(dashesIn(e.words), e.state).toEqual([]);
      expect(aiTellsIn(e.words), e.state).toEqual([]);
    }
    const by = Object.fromEntries(examples.map((e) => [e.state, e.words]));
    expect(by.change_plan).toContain("Nina chose Change it on plan v1");
    expect(by.ask_build_plan).toContain("with step build");
    expect(by.in_review).toContain("Pull request 251");
  });
});

describe("the errors the docs list", () => {
  const http = read("src/lib/work/keys/http.ts");
  const auth = read("src/lib/work/keys/auth.ts");
  const tools = read("src/lib/work/keyTools.ts");

  it("say each code's own message", () => {
    for (const e of [...WORK_GATE_ERRORS, ...WORK_TOOL_ERRORS, ...WORK_RULE_ERRORS]) {
      const message = (KEY_CALL_MESSAGES as Record<string, string>)[e.code] ?? (WORK_KEY_MESSAGES as Record<string, string>)[e.code] ?? (WORK_MESSAGES as Record<string, string>)[e.code];
      expect(e.message, e.code).toBe(message);
    }
  });

  it("give the status the code answers with", () => {
    for (const e of WORK_GATE_ERRORS) {
      if (Object.hasOwn(WORK_KEY_MESSAGES, e.code)) expect(auth, e.code).toMatch(new RegExp(`\\b${e.code}: ${e.status},`));
      else expect(http, e.code).toContain(`said("${e.code}", ${e.status}`);
    }
    for (const e of [...WORK_TOOL_ERRORS, ...WORK_RULE_ERRORS]) {
      if (Object.hasOwn(KEY_CALL_MESSAGES, e.code)) {
        const explicit = tools.includes(`refuse("${e.code}", ${e.status}`);
        const byDefault = e.status === 400 && tools.includes(`refuse("${e.code}")`);
        // A key's day caps answer refuse(full, 429); its access answers refuse(access, 403).
        const reserved = /_full_key$/.test(e.code) && e.status === 429 && tools.includes("refuse(full, 429)") && tools.includes(`"${e.code}"`);
        const access = ["read_only", "plan_read_only"].includes(e.code) && e.status === 403 && tools.includes("refuse(access, 403)");
        expect(explicit || byDefault || reserved || access, e.code).toBe(true);
      } else if (e.code === "invalid_input") {
        expect(invalidInput([]).status).toBe(e.status);
      } else {
        expect(refuse(e.code as WorkRefusal).status, e.code).toBe(e.status);
      }
    }
  });

  it("have words for every status they answer with", () => {
    for (const e of [...WORK_GATE_ERRORS, ...WORK_TOOL_ERRORS, ...WORK_RULE_ERRORS]) expect(WORK_STATUS_WORDS[e.status], `${e.code} ${e.status}`).toBeTruthy();
    for (const words of Object.values(WORK_STATUS_WORDS)) {
      expect(dashesIn(words)).toEqual([]);
      expect(aiTellsIn(words)).toEqual([]);
    }
  });
});

describe("/developers/work (WORK_KEYS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ORIGIN = "https://yougrow.test";

  async function load(on: boolean) {
    vi.resetModules();
    vi.stubEnv("DEVELOPERS_DOCS_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", on ? "true" : "false");
    const [docs, agent, md] = await Promise.all([import("./docs"), import("./agentDocs"), import("@/app/developers/work.md/route")]);
    return { ...docs, ...agent, md };
  }

  it("is listed, in llms.txt and served as Markdown only while the switch is on", async () => {
    const off = await load(false);
    expect(off.shownDocPages().map((p) => p.slug)).not.toContain("work");
    expect(off.llmsTxt(ORIGIN)).not.toContain("/developers/work");
    expect(off.llmsFullTxt(ORIGIN)).not.toContain("Work for coding agents");
    expect((await off.md.GET()).status).toBe(404);

    const on = await load(true);
    expect(on.shownDocPages().map((p) => p.slug)).toContain("work");
    expect(on.llmsTxt(ORIGIN)).toContain(`(${ORIGIN}/developers/work.md): `);
    const res = await on.md.GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/^# Work for coding agents\n/);
  });

  it("says how Antigravity conversations are recorded, only while the Sites tools are on (website builder slice 4)", async () => {
    vi.stubEnv("SITES_MCP_ENABLED", "true");
    const on = (await load(true)).pageMarkdown("work", ORIGIN)!;
    expect(on).toMatch(/`npx -y @yougrowai\/node@0\.8\.0 work-hook install https?:\/\/[^`\s]+ --for antigravity`/);
    expect(on).toContain("the key is for Claude Code or Antigravity");
    expect(on).toContain("transcripts_app");
    vi.stubEnv("SITES_MCP_ENABLED", "false");
    const off = (await load(true)).pageMarkdown("work", ORIGIN)!;
    expect(off).not.toContain("--for antigravity");
    expect(off).not.toContain("Claude Code or Antigravity");
  });

  it("documents every tool, every read, every error, the generic steps and the skill", async () => {
    const { pageMarkdown } = await load(true);
    const md = pageMarkdown("work", ORIGIN)!;
    for (const t of keyToolsNow()) expect(md, t.name).toContain(`| \`${t.name}\` | \`${t.kind}\` | ${t.description} |`);
    for (const r of WORK_REST_READS) expect(md, r.path).toContain(`| \`GET ${r.path}\` | \`${r.tool}\` |`);
    for (const e of [...WORK_GATE_ERRORS, ...WORK_TOOL_ERRORS]) expect(md, e.code).toContain(`| \`${e.code}\` | \`${e.status}\` | ${e.message}`);
    AGENT_STEPS.forEach((s, i) => expect(md, s.name).toContain(`${i + 1}. **${s.name}.** ${s.text}`));
    // The session steps the server's instructions add, after their own line.
    expect(md).toContain(SESSION_STEPS_INTRO);
    SESSION_STEPS.forEach((s, i) => expect(md, s.name).toContain(`${i + 1}. **${s.name}.** ${s.text}`));
    expect(md.indexOf(SESSION_STEPS_INTRO)).toBeGreaterThan(md.indexOf(AGENT_STEPS[AGENT_STEPS.length - 1]!.text));
    expect(md).not.toContain("There is no REST write");
    for (const e of nextExamples()) expect(md, e.state).toContain(`| \`${e.state}\` | ${e.words} |`);
    expect(md).toContain(`/blob/main/${WORK_SKILL_PATH})`);
    expect(existsSync(join(ROOT, WORK_SKILL_PATH))).toBe(true);
    // The key never appears whole: only the variable's name and the pattern.
    expect(md).toContain('-H "Authorization: Bearer $YOUGROW_WORK_KEY"');
    expect(md).not.toMatch(/ygw_[a-z2-7]{20}_/);
    expect(md).toContain(`(${ORIGIN}/help/work-keys.md)`);
    // Record coding sessions: the install line, the events, the hook's two routes, the scan's table and the cloud.
    expect(md).toMatch(/`npx -y @yougrowai\/node@0\.8\.0 work-hook install https?:\/\/[^`\s]+`/);
    for (const [event, waits] of HOOK_EVENT_ROWS) expect(md, event).toContain(`| \`${event}\` | \`${waits}\` |`);
    for (const route of [`POST ${HOOK_ROUTES.events}`, `PUT ${HOOK_ROUTES.part}`]) expect(md, route).toContain(`\`${route}\``);
    for (const kind of REMOVED_KINDS) expect(md, kind).toContain(`| \`${removedLabel(kind, ".env.local")}\` | \`${kind}\` |`);
    expect(md).toContain("`npx -y @yougrowai/node@0.8.0 work-hook entries --cloud`");
    expect(md).toContain("`YOUGROW_WORK_URL`");
    // The protocol versions the server agrees to, never the client's list (2025-03-26 is refused).
    expect(md).toContain(`Protocol versions: ${MCP_SERVER_VERSIONS.join(", ")}.`);
    expect(md).not.toContain("2025-03-26");
    for (const line of md.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("documents a brand's rules, suggest_rule and what it refuses only while they are on (WORK_RULES_ENABLED)", async () => {
    const { pageMarkdown } = await load(true);
    const off = pageMarkdown("work", ORIGIN)!;
    expect(off).not.toContain("suggest_rule");
    for (const e of WORK_RULE_ERRORS) expect(off, e.code).not.toContain(e.code);
    vi.stubEnv("WORK_RULES_ENABLED", "true");
    const on = pageMarkdown("work", ORIGIN)!;
    expect(on).toContain("| `suggest_rule` | `write` |");
    expect(on).toContain("`whoami` and `get_task` carry `rules`");
    expect(on).toContain("20 suggested a day, a key; 20 waiting and 20 kept, a brand");
    for (const e of WORK_RULE_ERRORS) expect(on, e.code).toContain(`| \`${e.code}\` | \`${e.status}\` | ${e.message} (MCP only)`);
    for (const line of on.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("names GitHub's quoted titles, in the note and the quoted blocks, only while the delivery line is on", async () => {
    const { pageMarkdown } = await load(true);
    const off = pageMarkdown("work", ORIGIN)!;
    expect(off).toContain(`Every answer carries \`note\`: "${KEY_NOTE}"`);
    expect(off).toContain("Text a coding agent, Vizzy or an import wrote comes back in `quoted` blocks, each with `by`: who wrote it. A task's own words are what people wrote.");
    expect(off).not.toContain("GitHub (`by`");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    const on = pageMarkdown("work", ORIGIN)!;
    expect(on).toContain(`Every answer carries \`note\`: "${KEY_NOTE_DELIVERY}"`);
    expect(on).toContain("Text a coding agent, Vizzy or an import wrote, and a pull request's title from GitHub (`by` kind `github`), comes back in `quoted` blocks, each with `by`: who wrote it. A task's own words are what people wrote.");
    for (const line of on.split("\n")) expect(dashesIn(line), line).toEqual([]);
  });
});
