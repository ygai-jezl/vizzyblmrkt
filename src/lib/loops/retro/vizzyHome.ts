import { AGENT_RE, HASH_RE } from "@/lib/types/vizzyTrace";
import { RETRO_LIMITS, type RetroSignal, type RetroVizzyHome } from "./types";
import { fitLine, listWords, plural } from "./words";

/**
 * Vizzy in the home brand this week (learning loops step 6, section 9 of the plan), pure: the home
 * brand's own `vw:` week (ADR-0037), read with the home brand's context and passed in. Counts only,
 * no words: chat turns, the versions that answered, engine errors and broken turns, and the tools
 * that replied with an error. It is that brand's own data, the same get_learning gives it, never a
 * count across brands: Vizzy across brands waits for 6b ("Vizzy across brands: not read yet").
 */

type Tree = Record<string, unknown>;
const isObj = (v: unknown): v is Tree => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
const isVz = (k: string) => k === "none" || HASH_RE.test(k);

/** The home brand's week as the entry keeps it, or null for a week with no turns at all. */
export function vizzyHomeWeek(d: unknown): RetroVizzyHome | null {
  const t = isObj(d) ? d : {};
  const turns = num(t.turns);
  if (turns === 0) return null;
  const versions = (isObj(t.vz) ? Object.entries(t.vz) : [])
    .filter((e): e is [string, Tree] => isVz(e[0]) && isObj(e[1]))
    .map(([vz, v]) => ({ vz, turns: num(v.turns), engine: num(isObj(v.out) ? v.out.engine : 0), broke: num(isObj(v.out) ? v.out.broke : 0) }))
    .filter((v) => v.turns > 0)
    .sort((a, b) => b.turns - a.turns || a.vz.localeCompare(b.vz))
    .slice(0, RETRO_LIMITS.vizzyVersions);
  // A tool counts by its name, however many versions of it answered (`name#hash`).
  const tools = new Map<string, { calls: number; errors: number }>();
  for (const [key, v] of isObj(t.tool) ? Object.entries(t.tool) : []) {
    if (!AGENT_RE.test(key) || !isObj(v)) continue;
    const name = key.split("#")[0]!;
    const was = tools.get(name) ?? { calls: 0, errors: 0 };
    tools.set(name, { calls: was.calls + num(v.calls), errors: was.errors + num(v.error) });
  }
  const toolErrors = [...tools.entries()]
    .filter(([, c]) => c.errors > 0)
    .map(([name, c]) => ({ name, calls: c.calls, errors: c.errors }))
    .sort((a, b) => b.errors - a.errors || a.name.localeCompare(b.name))
    .slice(0, RETRO_LIMITS.vizzyTools);
  return { turns, versions, toolErrors };
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** "Vizzy in Acme this week: 212 chat turns, all on version 4b90d1. 3 ended in an engine error; get_work replied with an error twice." */
export function vizzyHomeLine(v: RetroVizzyHome, brandName: string): RetroSignal {
  const all = v.versions.reduce((n, x) => n + x.turns, 0) === v.turns;
  const top = v.versions[0];
  const version = !top
    ? ""
    : v.versions.length === 1 && all
      ? top.vz === "none"
        ? ", none of them stamped with a version"
        : `, all on version ${top.vz}`
      : top.vz === "none"
        ? ", most with no version stamp"
        : `, most on version ${top.vz}`;
  const engine = v.versions.reduce((n, x) => n + x.engine, 0);
  const broke = v.versions.reduce((n, x) => n + x.broke, 0);
  const ended = [engine ? `${engine} ended in an engine error` : null, broke ? `${broke} broke before an answer` : null].filter((x): x is string => x !== null);
  const tools =
    v.toolErrors.length === 0
      ? null
      : v.toolErrors.length === 1
        ? `${v.toolErrors[0]!.name} replied with an error ${times(v.toolErrors[0]!.errors)}`
        : `tools replied with an error: ${listWords(v.toolErrors.map((t) => `${t.name} ${times(t.errors)}`))}`;
  const after = [ended.length ? listWords(ended) : null, tools].filter((x): x is string => x !== null);
  const words = `Vizzy in ${brandName} this week: ${plural(v.turns, "chat turn", "chat turns")}${version}.${after.length ? ` ${after.join("; ")}.` : ""}`;
  return { signal: "vizzy_home", family: "vizzy", key: "vizzy_home", words: fitLine(words), refs: [], who: [], value: engine + broke, cells: [], fires: false };
}
