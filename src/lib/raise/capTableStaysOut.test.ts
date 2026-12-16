import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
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
 */

const ROOT = process.cwd();
const CAP_USE = "equity.cap_table";
const capMeanings = new Set<string>([
  ...parseManifest(cartaManifest).produces.flatMap((p) => p.measures),
  ...Object.keys(MEANINGS).filter((k) => /^cap[A-Z]/.test(k)),
]);

/** The code that writes, checks and serves decks, investor updates and Ask the room answers. */
const PATHS = [
  "src/lib/raise/docs",
  "src/lib/raise/updates",
  "src/lib/raise/room/chat",
  "src/app/api/admin/raise/docs",
  "src/app/api/admin/raise/updates",
  "src/app/api/admin/raise/room/chat",
  "src/app/api/admin/raise/room/questions",
  "src/app/api/agent/raise/docs",
  "src/app/api/agent/raise/updates",
  "src/app/api/agent/raise/room-questions",
  "src/app/admin/raise/updates",
];

function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = join(dir, name);
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...sourcesUnder(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !path.includes("/testing/")) out.push(path);
  }
  return out;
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

  it("is never read by the code behind decks, updates and Ask the room", () => {
    const files = PATHS.flatMap(sourcesUnder);
    expect(files.length).toBeGreaterThan(40);
    const meaningWord = new RegExp(`\\b(?:${[...capMeanings].join("|")})\\b`);
    for (const file of files) {
      const text = readFileSync(join(ROOT, file), "utf8");
      expect(text.includes(CAP_USE), file).toBe(false);
      expect(/\bcarta\b/i.test(text), file).toBe(false);
      expect(meaningWord.test(text), file).toBe(false);
      // No read of a connected kind of data of its own: numbers come only through the measure reader.
      expect(/@\/lib\/connectors\/(?:byUse|agentApi|manifests)\b/.test(text), file).toBe(false);
      expect(/\b(?:readByUse|readLiveFor|agentLiveRead)\b/.test(text), file).toBe(false);
    }
  });
});
