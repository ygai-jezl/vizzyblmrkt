import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseManifest } from "@/lib/connectors/manifest";
import { cartaManifest } from "@/lib/connectors/manifests/carta";
import { MEANINGS } from "@/lib/metrics/meanings";
import { MEASURE_KEYS, MEASURES } from "@/lib/metrics/measures";
import { OUTCOMES } from "@/lib/metrics/outcomes";
import { BLOCK_MEANINGS } from "@/lib/raise/docs/types";

/**
 * Decks, investor updates and Ask the room refuse valuation, terms and ownership on purpose, so a
 * cap table's figures never reach them: they go to the founder's own Room lines, application answers
 * and Vizzy only. A deck block and an update number are measures (src/lib/metrics/measures.ts),
 * read through the measure reader from the sources the measure registry and the outcomes table name,
 * and Ask the room answers from its pack of stored Room, deck and brand words. This holds all three.
 * The files that read connected data of their own are an explicit list, over everything raise code
 * imports, however deep (its import closure within src/, through the connector modules that read
 * nothing, up to the ones that read).
 * The one raise reader of a cap table for that code is the match (capTableMatch.ts), which gives
 * back where a figure matched and never the figure, so what Vizzy writes from the chat can be checked
 * against it. The team's own reader (capTable/read.ts, RAISE_CAP_TABLE_ENABLED) gives figures to the
 * Room tab's lines and application drafts only, and every file in src that reaches it is listed.
 */

const ROOT = process.cwd();
const CAP_USE = "equity.cap_table";
const capMeanings = new Set<string>([
  ...parseManifest(cartaManifest).produces.flatMap((p) => p.measures),
  ...Object.keys(MEANINGS).filter((k) => /^cap[A-Z]/.test(k)),
]);

/**
 * The code that writes, checks and serves raise materials: decks, investor updates, the FAQ, Ask the
 * room and its pack, every canvas Vizzy writes through, the brand map Ask the room quotes, and every
 * raise route and page.
 */
const PATHS = ["src/lib/raise", "src/lib/canvas", "src/lib/brandMap/store.ts", "src/app/api/admin/raise", "src/app/api/agent/raise", "src/app/api/raise", "src/app/admin/raise", "src/app/room"];

/**
 * Connector modules that read no connected data: words, types, switches, the manifests and their
 * list (data only), and the pure helpers that shape an MCP tool's answer (mcp/result). The closure
 * follows into each, so a reader one of them imports is caught as theirs. Importing anything else
 * under src/lib/connectors (byUse, live, snapshots, service with its tokens and reads, agentApi,
 * safeFetch, files, people, handlers, mcp, oauth, collect and the rest) is a read of connected data
 * of its own.
 */
const NO_DATA = /^src\/lib\/connectors\/(?:flags|manifest|messages|helpText|grants|health|paths|keys|period|lag|pickWords|registry|catalog|manifests(?:\/[\w-]+)?|mcp\/result)$/;

/**
 * Every file raise code reaches that reads connected data of its own, with the connector modules it
 * imports and why. None but the match reads a cap table: Papermark's views for the room, Drive's files for the
 * room, Google Slides for a deck saved to Drive, the measure reader (only what the measure registry
 * and the outcomes table name, held above), the search, review and planning reads of Search
 * Console signals and shared parts, the cap table match (issues only), and the connector list's
 * two switch checks. A new one fails here until it is listed, so a cap table read (D2's) is added
 * on purpose, with its reason.
 */
const READS_ALLOWED: Record<string, string[]> = {
  // Papermark's views of the room's documents (room.views), and the words for a detail that failed.
  "src/lib/raise/room/papermark.ts": ["src/lib/connectors/byUse", "src/lib/connectors/mcp/hooks", "src/lib/connectors/people"],
  // A Drive file picked for the room: its name and whether it is still there.
  "src/lib/raise/room/drive.ts": ["src/lib/connectors/files"],
  "src/lib/raise/room/api.ts": ["src/lib/connectors/files"],
  "src/app/admin/raise/page.tsx": ["src/lib/connectors/files"],
  // A deck saved to the brand's own Google Drive as Slides.
  "src/lib/raise/docs/adminApi.ts": ["src/lib/connectors/service"],
  "src/lib/raise/docs/slides/save.ts": ["src/lib/connectors/safeFetch", "src/lib/connectors/service"],
  // Every deck block and update number: only the uses and meanings MEASURES and OUTCOMES name, and
  // neither names the cap table (the tests above); a shared part only when it is live.
  "src/lib/metrics/measureReader.ts": ["src/lib/connectors/byUse", "src/lib/connectors/outcomes", "src/lib/connectors/sources"],
  // Search over the brand's knowledge: whether a shared part may be read, never a provider's rows.
  "src/lib/search/query.ts": ["src/lib/connectors/sources"],
  // Keeping search up to date. A carousel Vizzy makes is indexed as it's saved (indexPlanAfterSave), which
  // reads only that plan. The same file has the sweep that lists Search Console's words for search.
  "src/lib/search/feeders.ts": ["src/lib/connectors/snapshots"],
  // Review's suggestions from Search Console signals, the offers to change how big a number one needs
  // (counts of the team's own answers, never a provider's rows), and which shared parts are live.
  "src/lib/review/summary.ts": ["src/lib/connectors/signals/cutoffs", "src/lib/connectors/signals/review", "src/lib/connectors/sources"],
  // The brand pack's Search Console planning lines.
  "src/lib/brandContext/pack.ts": ["src/lib/connectors/signals/planning"],
  // Where a new article came from, for the plans Vizzy makes in a chat: whether a person planned it
  // from a Search Console suggestion, told by the suggestion's id and never its numbers.
  "src/lib/content/blog/cameFrom.ts": ["src/lib/connectors/signals/review", "src/lib/connectors/signals/store"],
  // The one raise reader of a cap table: it returns issues only, never figures.
  "src/lib/raise/capTableMatch.ts": ["src/lib/connectors/byUse"],
  // The team's cap table reader (RAISE_CAP_TABLE_ENABLED): figures for the Room tab's lines and
  // application drafts only, under the planning grant rule (job raise_room), each read run as
  // whoever asked (service's readLiveManyFor). Every file that reaches it is in CAP_READER_REACH.
  "src/lib/raise/capTable/read.ts": ["src/lib/connectors/byUse", "src/lib/connectors/service"],
  // Find investors: firms a connected tool finds (use investors.find, stream shape firms), and the
  // country names its search takes. A cap table is numbers, so its connector gives no firms stream.
  "src/lib/raise/find/find.ts": ["src/lib/connectors/investors", "src/lib/connectors/mcp/find"],
  // What a brand is raising, matched with its own pasted lists (RAISE_BRIEF_ENABLED): the same country names, never a read.
  "src/lib/raise/brief/countries.ts": ["src/lib/connectors/mcp/find"],
  // A list of investors in a Google Sheet the team picks: which Drive connections they have of their own.
  "src/lib/raise/brief/page.ts": ["src/lib/connectors/files"],
  // Vizzy's side of it: whether an admin let Vizzy see the connection, and the words when not.
  "src/lib/raise/find/agentApi.ts": ["src/lib/connectors/agentApi", "src/lib/connectors/service"],
  // The connector list (reached through manifests and catalog): only whether this copy has Google
  // sign in and share access set up (isGoogleSignInConfigured, isShareAccessConfigured), never a read.
  "src/lib/connectors/registry.ts": ["src/lib/connectors/google", "src/lib/connectors/shareAccess"],
};

/**
 * Files in that closure that name the cap table's use, Carta or a cap meaning on purpose, and why.
 * Every other file fails the text check.
 */
const NAMES_ALLOWED: Record<string, string> = {
  // The dictionary of every number's meaning, the cap table's among them.
  "src/lib/metrics/meanings.ts": "defines the cap meanings",
  // The ontology's map of every type and the measures each connector makes, for docs/ONTOLOGY.md.
  "src/lib/ontology/registry.ts": "lists Carta's measures among every connector's",
  // The one raise reader of a cap table: the use it reads and the figures it matches.
  "src/lib/raise/capTableMatch.ts": "reads the cap table to match, and gives back no figure",
  // The pure matching it uses: which cap meanings are matched, given figures a caller read. No reader.
  "src/lib/raise/capFigures.ts": "names the cap meanings it matches, and reads nothing",
  // The team's cap table reader: the use it reads and the meanings of the figures it gives.
  "src/lib/raise/capTable/read.ts": "asks for the cap table by its use and its meanings, for the team only",
};

/** The team's cap table reader, by its path without an extension. */
const CAP_READER = "src/lib/raise/capTable/read";

/**
 * Every source file that reaches the team's cap table reader through its imports, directly or
 * through other files, and why. A new caller anywhere in src fails here until it is listed, so a
 * deck, an update, the room an investor opens or Ask the room can't start reading it by an indirect
 * path.
 */
const CAP_READER_REACH: Record<string, string> = {
  "src/lib/raise/capTable/read.ts": "the reader",
  "src/lib/raise/capTable/room.ts": "the Room tab's lines, for the team",
  "src/app/api/admin/raise/room/cap-table/route.ts": "the route the Room tab asks for its lines after it opens",
  "src/lib/raise/capTable/applications.ts": "the figures offered to an application draft",
  "src/lib/raise/applications/api.ts": "application reads and saves, and Vizzy's application read",
  "src/app/api/admin/raise/applications/route.ts": "the applications list and New application, through api.ts (they never read the cap table)",
  "src/app/api/admin/raise/applications/[applicationId]/route.ts": "an application's page read and save",
  "src/app/api/admin/raise/applications/[applicationId]/cap-table/route.ts": "the route an application's page asks for its figures after it opens",
  "src/app/api/agent/raise/applications/route.ts": "Vizzy's application read (get_raise_application)",
  "src/app/admin/raise/applications/[applicationId]/page.tsx": "an application's page, which never waits for the cap table",
  "src/app/admin/raise/page.tsx": "the Raise kit's Applications tab, through api.ts (it never reads the cap table)",
  "src/lib/canvas/kinds/raiseApplication.ts": "Vizzy's saved application answers, checked against the figures",
  "src/lib/canvas/registry.ts": "every canvas kind, raise_application among them",
  "src/app/api/agent/canvas/route.ts": "Vizzy's canvases, through the registry: only raise_application reads",
  "src/app/api/admin/agent/chat/route.ts": "Vizzy's chat, through the canvas registry: only raise_application reads",
};

/**
 * Decks, investor updates, the FAQ, the room and Ask the room, and their routes and pages: none of it
 * may reach the team's reader. The Room tab's own cap table route is the team's, beside the room's.
 */
const KEPT_AWAY =
  /^src\/(?:lib\/raise\/(?:docs|updates|said|room|pipeline|shortlist)\/|app\/room\/|app\/api\/raise\/|app\/api\/(?:admin|agent)\/raise\/(?:(?:docs|updates|said|faq|room-questions|pipeline|shortlist)\/|room\/(?!cap-table\/))|app\/admin\/raise\/(?:\[docId\]|updates)\/)/;

function sourcesUnder(path: string): string[] {
  if (!statSync(join(ROOT, path)).isDirectory()) return [path];
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, path))) {
    const child = join(path, name);
    if (statSync(join(ROOT, child)).isDirectory()) out.push(...sourcesUnder(child));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !child.includes("/testing/")) out.push(child);
  }
  return out;
}

/**
 * Some source with its comments blanked out and its strings kept, so a quote or `;` in a comment
 * between an import's braces can't hide the import. A string ends at its quote, or at the line's end
 * for ' and ".
 */
function withoutComments(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    const next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c && (c === "`" || text[j] !== "\n")) j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * Each module a file imports for its values (never `import type`), by its path from the repo without
 * an extension: @/ and relative paths alike, re-exports, `import()` and `import x = require()`.
 * Comments are blanked first.
 */
function valueImports(file: string, source: string): string[] {
  const out = new Set<string>();
  const text = withoutComments(source);
  const specs = [
    ...[...text.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm)].map((m) => m[1]!),
    ...[...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]!),
    ...[...text.matchAll(/\bimport\s+\w+\s*=\s*require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]!),
  ];
  for (const spec of specs) {
    const path = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? join(dirname(file), spec) : null;
    if (path) out.add(path.replace(/\.(?:tsx?|js)$/, "").replace(/\/index$/, ""));
  }
  return [...out];
}

const readsData = (m: string) => m.startsWith("src/lib/connectors/") && !m.startsWith("src/lib/connectors/testing/") && !NO_DATA.test(m);

/** A module's file: path.ts, path.tsx or its index, or null (a JSON file, a style, a package). */
function fileOf(mod: string, has: (file: string) => boolean): string | null {
  return [`${mod}.ts`, `${mod}.tsx`, `${mod}/index.ts`, `${mod}/index.tsx`].find(has) ?? null;
}

/**
 * Everything some files import, however deep, within src/: each file reached, and for each the
 * connector modules it imports that read connected data. A connector module that reads is the edge,
 * as the reader check stands there; one that reads nothing (NO_DATA) is followed like any other file.
 */
function closureOf(start: readonly string[], read: (file: string) => string | null): { files: string[]; reads: Record<string, string[]> } {
  const seen = new Set(start);
  const queue = [...start];
  const reads: Record<string, string[]> = {};
  while (queue.length) {
    const file = queue.shift()!;
    const text = read(file);
    if (text === null) continue;
    for (const mod of valueImports(file, text)) {
      if (readsData(mod)) {
        reads[file] = [...new Set([...(reads[file] ?? []), mod])].sort();
        continue;
      }
      if (mod.startsWith("src/lib/connectors/testing/")) continue;
      if (!mod.startsWith("src/")) continue;
      const next = fileOf(mod, (f) => read(f) !== null);
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return { files: [...seen], reads };
}

const readRepo = (file: string): string | null => (existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8") : null);

describe("a cap table's figures stay out of decks, investor updates and Ask the room", () => {
  it("knows Carta's numbers", () => {
    expect(capMeanings.size).toBeGreaterThanOrEqual(10);
    expect(parseManifest(cartaManifest).uses).toContain(CAP_USE);
  });

  it("is no measure, so no deck block or update number can name one", () => {
    for (const key of capMeanings) {
      expect((MEASURE_KEYS as readonly string[]).includes(key), key).toBe(false);
      expect((BLOCK_MEANINGS as readonly string[]).includes(key), key).toBe(false);
    }
    for (const m of MEASURES) {
      for (const f of m.from) {
        if (!("connected" in f)) continue;
        expect(f.connected.use, m.key).not.toBe(CAP_USE);
        for (const k of f.connected.measures) expect(capMeanings.has(k), `${m.key} reads ${k}`).toBe(false);
      }
    }
  });

  it("is no outcome a strategy or the measure reader reads", () => {
    for (const o of Object.values(OUTCOMES)) {
      for (const s of o.sources) {
        expect(s.use, o.kind).not.toBe(CAP_USE);
        for (const k of s.measures) expect(capMeanings.has(k), `${o.kind} reads ${k}`).toBe(false);
      }
    }
  });

  it("is read by none of that code, however deep: the files that read connected data of their own are exactly the ones listed", () => {
    const start = PATHS.flatMap(sourcesUnder);
    expect(start.length).toBeGreaterThan(150);
    const { files, reads } = closureOf(start, readRepo);
    expect(files.length).toBeGreaterThan(start.length);
    expect(reads).toEqual(READS_ALLOWED);
    // The connector modules that read nothing were followed, and only the list imports from a reader: two switch checks.
    expect(files.filter((f) => f.startsWith("src/lib/connectors/")).length).toBeGreaterThan(10);
    expect(Object.keys(reads).filter((f) => f.startsWith("src/lib/connectors/"))).toEqual(["src/lib/connectors/registry.ts"]);
    expect(readRepo("src/lib/connectors/registry.ts")!.match(/^import [^;]+from "\.\/(?:google|shareAccess)";$/gm)).toEqual([
      `import { isGoogleSignInConfigured, isSignInOriginAvailable } from "./google";`,
      `import { isShareAccessConfigured } from "./shareAccess";`,
    ]);
    // And no file outside the connector modules (whose manifests define them) names the cap table's
    // use, Carta or a cap meaning.
    const meaningWord = new RegExp(`\\b(?:${[...capMeanings].join("|")})\\b`);
    const naming = files.filter((file) => {
      if (file.startsWith("src/lib/connectors/")) return false;
      const text = readRepo(file)!;
      return text.includes(CAP_USE) || /\bcarta\b/i.test(text) || meaningWord.test(text);
    });
    expect(naming.sort()).toEqual(Object.keys(NAMES_ALLOWED).sort());
  });

  it("lets only the match name the cap table check's job, which reads a cap table's streams all at once", () => {
    // Outside the connector modules that define and honour it, the match alone names the job.
    const naming = sourcesUnder("src").filter((f) => readRepo(f)!.includes("cap_table_check"));
    expect(naming.sort()).toEqual(["src/lib/connectors/byUse.ts", "src/lib/connectors/grants.ts", "src/lib/connectors/service.ts", "src/lib/raise/capTableMatch.ts"]);
    // It reads all of a cap table's streams at once (readLiveManyFor), the only way the service honours the job.
    const match = readRepo("src/lib/raise/capTableMatch.ts")!;
    expect(match.match(/readByUse\(c, CAP_TABLE_USE, \{[^}]*across: true \}, \{ db: deps\.db, job: "cap_table_check" \}\)/g)).toHaveLength(1);
    expect(readRepo("src/lib/connectors/service.ts")!).toContain(`if (actor.kind === "job" && actor.job === "cap_table_check") return refuse(403, "no_read_grant");`);
  });

  it("gives a cap figure to no deck, update, FAQ or room code: the match is its one reader, and it hands back places and kinds only", async () => {
    const match = await import("./capTableMatch");
    // Nothing that reads or returns a figure is exported: words and the use only.
    expect(Object.keys(match).sort()).toEqual(["CAP_CLOSED_WORDS", "CAP_TABLE_USE", "CAP_UNCHECKED_WORDS", "capNotCheckedWords", "capReadersOnlyWords", "capTableCheck", "capTableIssueLines", "capTableIssues", "capTableWords", "capWordsWithoutTakeOut"]);
    const read = async () => ({
      reads: [{ connectionId: "dcn_cap", connectorId: "carta", connector: "Carta", stream: "round_values", from: "live" as const, period: null, rows: [{ keys: { currency: "USD" }, m: { capPostMoney: 19_850_000 } }], more: false, notes: [], meanings: {} }],
      failed: [],
    });
    const issues = await match.capTableIssues({ tenantId: "ten_cap", region: "us", role: "admin", userId: "usr_cap" } as Parameters<typeof match.capTableIssues>[0], { places: [{ where: "answer", text: "Valued at $19.85M" }] }, { read, offered: () => true });
    // Only the place, a code and the same words whichever figure matched: not the figure, nor which one it was.
    expect(issues.map((i) => Object.keys(i).sort())).toEqual([["code", "where", "words"]]);
    expect(JSON.stringify(issues)).not.toMatch(/19|85|post money|capPostMoney/i);
    // The check with its notice hands back the same places, and a notice that names only the tool.
    const check = await match.capTableCheck({ tenantId: "ten_cap", region: "us", role: "admin", userId: "usr_cap" } as Parameters<typeof match.capTableCheck>[0], { places: [{ where: "answer", text: "Valued at $19.85M" }] }, { read, offered: () => true });
    expect(Object.keys(check).sort()).toEqual(["issues", "notice"]);
    expect(JSON.stringify(check)).not.toMatch(/19|85|post money|capPostMoney/i);
    // The pure matching it uses imports no reader.
    expect(closureOf(["src/lib/raise/capFigures.ts"], readRepo).reads).toEqual({});
    // And every file that reaches a cap table reader is the match itself, or the team's own reader,
    // which the next test holds to the Room tab and application drafts.
    const { reads } = closureOf(PATHS.flatMap(sourcesUnder), readRepo);
    const capReaders = Object.keys(reads).filter((f) => readRepo(f)!.includes(CAP_USE) || readRepo(f)!.includes("CAP_TABLE_USE"));
    expect(capReaders.sort()).toEqual(["src/lib/raise/capTable/read.ts", "src/lib/raise/capTableMatch.ts"]);
    // It imports the match and walks every raise source's imports: about 2 seconds, and far longer on a busy machine.
  }, 120_000);

  it("lets only the team's Room tab and application drafts reach the team's reader: every file in src that imports it, directly or not, is listed", () => {
    const has = (f: string) => existsSync(join(ROOT, f));
    const all = sourcesUnder("src");
    const imports = new Map(all.map((f) => [f, valueImports(f, readRepo(f)!).map((m) => fileOf(m, has)).filter((x): x is string => x !== null)] as const));
    const reached = new Set([fileOf(CAP_READER, has)!]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [f, deps] of imports) {
        if (reached.has(f) || !deps.some((d) => reached.has(d))) continue;
        reached.add(f);
        grew = true;
      }
    }
    expect([...reached].sort()).toEqual(Object.keys(CAP_READER_REACH).sort());
    for (const f of reached) expect(KEPT_AWAY.test(f), f).toBe(false);
    // The deck, update and room routes and pages are real paths, so the rule above can catch them.
    for (const dir of [
      "src/lib/raise/docs",
      "src/lib/raise/updates",
      "src/lib/raise/room",
      "src/app/room",
      "src/app/api/admin/raise/docs",
      "src/app/api/admin/raise/room",
      "src/app/api/agent/raise/room",
      "src/app/api/agent/raise/updates",
      "src/app/api/agent/raise/faq",
      "src/app/admin/raise/[docId]",
      "src/app/admin/raise/updates",
    ]) {
      expect(has(dir), dir).toBe(true);
      expect(KEPT_AWAY.test(`${dir}/x.ts`), dir).toBe(true);
    }
    expect(KEPT_AWAY.test("src/app/api/admin/raise/room/cap-table/route.ts")).toBe(false);
  });

  it("follows imports through files outside raise code, the way a cap table read would hide", () => {
    const repo: Record<string, string> = {
      "src/lib/raise/updates/numbers.ts": `import { equityTotals } from "@/lib/equity/read";\nexport const n = equityTotals;`,
      "src/lib/equity/read.ts": `import x = require("./deeper");\nexport const equityTotals = () => import("@/lib/equity/reader");`,
      "src/lib/equity/deeper.ts": `export * from "../equity/words";`,
      "src/lib/equity/words.ts": `export const WORD = "shares";`,
      "src/lib/equity/reader/index.ts": `import { readByUse } from "@/lib/connectors/byUse";\nexport const read = () => readByUse(ctx, "${CAP_USE}");`,
    };
    const { files, reads } = closureOf(["src/lib/raise/updates/numbers.ts"], (f) => repo[f] ?? null);
    expect(files.sort()).toEqual(Object.keys(repo).sort());
    expect(reads).toEqual({ "src/lib/equity/reader/index.ts": ["src/lib/connectors/byUse"] });
    expect(files.filter((f) => repo[f]!.includes(CAP_USE))).toEqual(["src/lib/equity/reader/index.ts"]);
  });

  it("follows into the connector modules that read nothing, so a reader one of them imports is caught", () => {
    const repo: Record<string, string> = {
      "src/lib/raise/faq/words.ts": `import { CONNECTOR_ERRORS } from "@/lib/connectors/messages";\nexport const W = CONNECTOR_ERRORS;`,
      "src/lib/connectors/messages.ts": `export { helpOf } from "./helpText";`,
      "src/lib/connectors/helpText.ts": `import { readByUse } from "./byUse";\nexport const helpOf = readByUse;`,
    };
    const { files, reads } = closureOf(["src/lib/raise/faq/words.ts"], (f) => repo[f] ?? null);
    expect(files.sort()).toEqual(Object.keys(repo).sort());
    expect(reads).toEqual({ "src/lib/connectors/helpText.ts": ["src/lib/connectors/byUse"] });
  });

  it("catches every way of importing a reader: by @/, relative, re-exported or loaded later, never a type alone", () => {
    const at = "src/lib/raise/docs/made-up.ts";
    const imports = (text: string) => valueImports(at, text).filter(readsData);
    expect(imports(`import { readByUse } from "@/lib/connectors/byUse";`)).toEqual(["src/lib/connectors/byUse"]);
    expect(imports(`import { readLive } from "../../connectors/live";`)).toEqual(["src/lib/connectors/live"]);
    expect(imports(`import {\n  readSnapshot,\n} from "@/lib/connectors/snapshots";`)).toEqual(["src/lib/connectors/snapshots"]);
    expect(imports(`export { connectionToken } from "@/lib/connectors/service";`)).toEqual(["src/lib/connectors/service"]);
    expect(imports(`const { agentLiveRead } = await import("@/lib/connectors/agentApi");`)).toEqual(["src/lib/connectors/agentApi"]);
    expect(imports(`import { mcpLive } from "@/lib/connectors/mcp/hooks.ts";`)).toEqual(["src/lib/connectors/mcp/hooks"]);
    expect(imports(`import live = require("@/lib/connectors/live");`)).toEqual(["src/lib/connectors/live"]);
    expect(imports(`import type { ServiceDeps } from "@/lib/connectors/service";`)).toEqual([]);
    expect(imports(`import { isConnectorsEnabled } from "@/lib/connectors/flags";`)).toEqual([]);
    // A quote or ; in a comment between the braces hides nothing, and an import in a comment is none.
    expect(imports(`import {\n  readSnapshot, // the team's; really\n} from "@/lib/connectors/snapshots";`)).toEqual(["src/lib/connectors/snapshots"]);
    expect(imports(`import { /* it's "here"; */ readLive } from "@/lib/connectors/live";`)).toEqual(["src/lib/connectors/live"]);
    expect(imports(`// import { readLive } from "@/lib/connectors/live";\nconst url = "https://example.com/x";`)).toEqual([]);
  });
});
