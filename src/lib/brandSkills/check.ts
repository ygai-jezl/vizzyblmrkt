import type { BrandSkillFile, BrandSkillFinding, BrandSkillLook } from "@/lib/types/brandSkill";

/**
 * Reads a skill for what may not work here, or what an admin should see before turning it on. Plain
 * code, no AI. It finds words that look like tools and commands, so it can mark a line that is fine:
 * it never blocks, and says "may". The one thing that stops a skill being turned on is having more
 * to mark than the list holds, because then nobody can see it all.
 */

export const MAX_FINDINGS = 200;
const QUOTE = 160;

const SCRIPT_FILE = /(^|\/)scripts\/|\.(py|pyc|sh|bash|zsh|fish|js|mjs|cjs|ts|tsx|jsx|rb|pl|php|go|rs|java|jar|lua|r|ps1|psm1|bat|cmd|vbs|applescript|exe|dll|so|dylib|wasm|ipynb|sql|swift|c|cpp|cs|command)$/i;
const TEXT_FILE = /\.(md|markdown|txt|csv|tsv|json|ya?ml)$/i;
/** The longest reference file Vizzy could be shown. */
const MAX_TEXT_FILE = 300_000;

/** What a file is here. Only `text` could ever be shown to Vizzy. */
export function fileKind(path: string, bytes: Buffer): BrandSkillFile["kind"] {
  if (/(^|\/)evals?\//i.test(path)) return "test";
  if (SCRIPT_FILE.test(path) || bytes.subarray(0, 2).toString("latin1") === "#!") return "script";
  return TEXT_FILE.test(path) && bytes.length <= MAX_TEXT_FILE && textOf(bytes) !== null ? "text" : "other";
}

/** The bytes as text, or null when they aren't UTF-8 text. */
export function textOf(bytes: Buffer): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}

// Characters nobody sees: zero width spaces, direction overrides, tag characters and soft hyphens.
// The joiners (U+200C, U+200D) and direction marks (U+200E, U+200F) are ordinary in emoji, Persian,
// Hindi, Arabic and Hebrew, so they stay. Flags such as Scotland's are drawn with tag characters.
// Only the three real flags: any other run of tag characters is text a person can't see. Variation
// selectors past the first sixteen, and long runs of joiners or selectors, can spell words out too.
const FLAG = /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;
const HIDDEN = /[\u00AD\u115F\u180E\u200B\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFF9-\uFFFB\u{1D173}-\u{1D17A}\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
// Ordinary alone or in a pair, never in a long run. Looked for once the rest are out, so one of
// those can't sit between them and hide the run.
const HIDDEN_RUN = /(?:\u034F|[\u200C-\u200F]|[\uFE00-\uFE0F]){3,}/gu;

const hasHidden = (line: string) => withoutHidden(line) !== line;

/** The text without characters nobody sees: what any model is given. */
export function withoutHidden(text: string): string {
  const flags: string[] = [];
  return text
    .replace(FLAG, (f) => `\uE000${flags.push(f) - 1}\uE001`)
    .replace(HIDDEN, "")
    .replace(HIDDEN_RUN, "")
    .replace(/\uE000(\d+)\uE001/g, (whole, i: string) => flags[Number(i)] ?? whole);
}

const COMMAND = /(?:^|`)\s*(?:\$\s+)?(?:np[mx]|pnpm|yarn|node|python3?|pip3?|uv|bash|sh|zsh|git|gh|curl|wget|docker|brew|apt(?:-get)?|make|cargo|claude|ffmpeg|pandoc|sudo|chmod|mkdir)\s+[^\s`]/;
const CODE_FENCE = /^\s*(?:```|~~~)\s*(?:bash|sh|shell|zsh|console|python|py|javascript|js|typescript|ts|ruby|powershell|sql)\b/i;
const TOOL_NAME = /\bmcp__\w+|\b(?:WebSearch|WebFetch|TodoWrite|AskUserQuestion|NotebookEdit|ToolSearch|MultiEdit)\b|\b(?:Bash|Read|Write|Edit|Glob|Grep|Task|Agent|Skill)\s+tool\b|\bsub-?agents?\b|\bMCP\b/;
const TOOL_ACT = /\b(?:search|browse|look (?:it |this |them )?up on|check) the (?:web|internet)\b|\bgoogle (?:it|for|the)\b|\b(?:run|execute) (?:the |this |a )?(?:script|command|code)\b|\bopen (?:the |a )?(?:browser|terminal)\b/i;
const LINK = /https?:\/\/[^\s<>"'`)\]}]+/gi;
// What a link may hold is bounded, brackets apart, so a long line can't make this slow.
const NAMED_FILE = /\]\((?!https?:|mailto:|#|\/)([^()\s[\]]{1,300})\)|(?<![\w/.-])((?:\.\/)?(?:references?|scripts?|assets?|templates?|examples?|evals?|resources?)\/[\w./-]*\w\.\w+)/gi;

const quote = (line: string) => withoutHidden(line).trim().slice(0, QUOTE);

/**
 * What one piece of text holds, by line. `file` is null for the instructions. It stops once it has
 * more than `room`, because a small .zip can hold millions of lines to mark.
 */
export function findingsIn(text: string, file: string | null, paths: ReadonlySet<string>, room: number = MAX_FINDINGS): BrandSkillFinding[] {
  const out: BrandSkillFinding[] = [];
  const said = new Set<string>();
  const folder = file?.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
  for (const [i, line] of text.split("\n").entries()) {
    if (out.length > room) break;
    const add = (kind: BrandSkillFinding["kind"], words: string) => out.push({ kind, file, line: i + 1, text: words });
    if (hasHidden(line)) add("hidden", quote(line));
    if (COMMAND.test(line) || CODE_FENCE.test(line) || TOOL_NAME.test(line) || TOOL_ACT.test(line)) add("tool", quote(line));
    for (const m of line.matchAll(LINK)) {
      if (out.length > room) break;
      // Cut first: trimming the end of a very long run is slow.
      const url = m[0].slice(0, QUOTE).replace(/[.,;:!?]+$/, "");
      if (!said.has(url)) add("link", url);
      said.add(url);
    }
    for (const m of line.matchAll(NAMED_FILE)) {
      if (out.length > room) break;
      const named = (m[1] ?? m[2] ?? "").replace(/#.*$/, "").replace(/^\.\//, "");
      if (!named || said.has(named) || !/\.\w+$/.test(named)) continue;
      said.add(named);
      if (!paths.has(named) && !paths.has(`${folder}${named}`)) add("missing", named.slice(0, QUOTE));
    }
  }
  return out;
}

/** Header settings that say nothing about how a skill runs. */
const PLAIN_SETTINGS = new Set(["license", "version", "author", "metadata", "compatibility"]);

export interface SkillCheck {
  look: BrandSkillLook;
  /** False when there was more to mark than the list holds. */
  whole: boolean;
  findings: BrandSkillFinding[];
}

/** The whole check: the instructions as they are now, and what its files held when they arrived. */
export function checkSkill(skill: { name: string; description: string; instructions: string; settings: readonly string[]; files: readonly BrandSkillFile[]; fileFindings: readonly BrandSkillFinding[]; filesWhole: boolean }): SkillCheck {
  const paths = new Set(["SKILL.md", ...skill.files.map((f) => f.path)]);
  const lines = skill.instructions.split("\n");
  const scripts = skill.files
    .filter((f) => f.kind === "script")
    .map((f): BrandSkillFinding => {
      const at = lines.findIndex((l) => l.includes(f.path));
      return { kind: "script", file: null, line: at < 0 ? null : at + 1, text: f.path };
    });
  const settings = skill.settings.filter((s) => !PLAIN_SETTINGS.has(s)).map((s): BrandSkillFinding => ({ kind: "setting", file: null, line: null, text: s.slice(0, QUOTE) }));
  const hiddenWords = [skill.name, skill.description].filter(hasHidden).map((s): BrandSkillFinding => ({ kind: "hidden", file: null, line: null, text: quote(s) }));
  const own = [...scripts, ...hiddenWords, ...findingsIn(skill.instructions, null, paths), ...settings];
  const all = [...own, ...skill.fileFindings];
  const look = scripts.length ? "cant_run" : all.some((f) => f.kind === "tool" || f.kind === "hidden" || f.kind === "missing") ? "needs_look" : "ready";
  return { look, whole: skill.filesWhole && own.length <= MAX_FINDINGS, findings: [...own.slice(0, MAX_FINDINGS), ...skill.fileFindings] };
}
