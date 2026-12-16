import { readdirSync, readFileSync, statSync } from "node:fs";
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
 * and Ask the room answers from its pack of stored Room, deck and brand words. This holds all three,
 * and the files of raise code that read connected data of their own are an explicit list. What
 * Vizzy writes from the chat is held by the shared word list (capTableWords.ts).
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
 * Connector modules that read no connected data: words, types, switches and the manifests (data
 * only). Importing anything else under src/lib/connectors (byUse, live, snapshots, service with its
 * tokens and reads, agentApi, safeFetch, files, people, handlers, mcp, oauth, collect and the rest)
 * is a read of connected data of its own.
 */
const NO_DATA = /^src\/lib\/connectors\/(?:flags|manifest|messages|helpText|grants|health|paths|keys|period|lag|pickWords|registry|catalog|manifests\/[\w-]+)$/;

/**
 * Every file above that reads connected data of its own, with the connector modules it imports and
 * why. None reads a cap table: Papermark's views for the room, Drive's files for the room, and Google
 * Slides for a deck saved to Drive. A new one fails here until it is listed, so a cap table read
 * (D2's) is added on purpose, with its reason.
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
};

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

/** Each module a file imports for its values (never `import type`), by its path from the repo without an extension: @/ and relative paths alike. */
function valueImports(file: string, text: string): string[] {
  const out = new Set<string>();
  const specs = [
    ...[...text.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm)].map((m) => m[1]!),
    ...[...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]!),
  ];
  for (const spec of specs) {
    const path = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? join(dirname(file), spec) : null;
    if (path) out.add(path.replace(/\.(?:tsx?|js)$/, "").replace(/\/index$/, ""));
  }
  return [...out];
}

/** The connector modules a file imports that read connected data. */
function connectedReads(file: string): string[] {
  const text = readFileSync(join(ROOT, file), "utf8");
  return valueImports(file, text)
    .filter((m) => m.startsWith("src/lib/connectors/") && !m.startsWith("src/lib/connectors/testing/") && !NO_DATA.test(m))
    .sort();
}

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

  it("is read by none of that code: the files that read connected data of their own are exactly the ones listed", () => {
    const files = PATHS.flatMap(sourcesUnder);
    expect(files.length).toBeGreaterThan(150);
    const reading: Record<string, string[]> = {};
    for (const file of files) {
      const reads = connectedReads(file);
      if (reads.length) reading[file] = reads;
    }
    expect(reading).toEqual(READS_ALLOWED);
    // And none of them, nor any other, names the cap table's use, Carta or a cap meaning.
    const meaningWord = new RegExp(`\\b(?:${[...capMeanings].join("|")})\\b`);
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), "utf8");
      expect(text.includes(CAP_USE), file).toBe(false);
      expect(/\bcarta\b/i.test(text), file).toBe(false);
      expect(meaningWord.test(text), file).toBe(false);
    }
  });

  it("catches every way of importing a reader: by @/, relative, re-exported or loaded later, never a type alone", () => {
    const at = "src/lib/raise/docs/made-up.ts";
    const imports = (text: string) => valueImports(at, text).filter((m) => m.startsWith("src/lib/connectors/") && !NO_DATA.test(m));
    expect(imports(`import { readByUse } from "@/lib/connectors/byUse";`)).toEqual(["src/lib/connectors/byUse"]);
    expect(imports(`import { readLive } from "../../connectors/live";`)).toEqual(["src/lib/connectors/live"]);
    expect(imports(`import {\n  readSnapshot,\n} from "@/lib/connectors/snapshots";`)).toEqual(["src/lib/connectors/snapshots"]);
    expect(imports(`export { connectionToken } from "@/lib/connectors/service";`)).toEqual(["src/lib/connectors/service"]);
    expect(imports(`const { agentLiveRead } = await import("@/lib/connectors/agentApi");`)).toEqual(["src/lib/connectors/agentApi"]);
    expect(imports(`import { mcpLive } from "@/lib/connectors/mcp/hooks.ts";`)).toEqual(["src/lib/connectors/mcp/hooks"]);
    expect(imports(`import type { ServiceDeps } from "@/lib/connectors/service";`)).toEqual([]);
    expect(imports(`import { isConnectorsEnabled } from "@/lib/connectors/flags";`)).toEqual([]);
  });
});
