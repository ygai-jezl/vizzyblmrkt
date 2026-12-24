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
const FLAG = /\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/gu;
const HIDDEN = /[\u00AD\u200B\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

const hasHidden = (line: string) => line.replace(FLAG, "").search(HIDDEN) >= 0;

/** The text without characters nobody sees: what any model is given. */
export function withoutHidden(text: string): string {
  const flags: string[] = [];
  return text
    .replace(FLAG, (f) => `\uE000${flags.push(f) - 1}\uE001`)
    .replace(HIDDEN, "")
    .replace(/\uE000(\d+)\uE001/g, (whole, i: string) => flags[Number(i)] ?? whole);
}

const COMMAND = /(?:^|`)\s*(?:\$\s+)?(?:np[mx]|pnpm|yarn|node|python3?|pip3?|uv|bash|sh|zsh|git|gh|curl|wget|docker|brew|apt(?:-get)?|make|cargo|claude|ffmpeg|pandoc|sudo|chmod|mkdir)\s+[^\s`]/;
const CODE_FENCE = /^\s*(?:```|~~~)\s*(?:bash|sh|shell|zsh|console|python|py|javascript|js|typescript|ts|ruby|powershell|sql)\b/i;
const TOOL_NAME = /\bmcp__\w+|\b(?:WebSearch|WebFetch|TodoWrite|AskUserQuestion|NotebookEdit|ToolSearch|MultiEdit)\b|\b(?:Bash|Read|Write|Edit|Glob|Grep|Task|Agent|Skill)\s+tool\b|\bsub-?agents?\b|\bMCP\b/;
const TOOL_ACT = /\b(?:search|browse|look (?:it |this |them )?up on|check) the (?:web|internet)\b|\bgoogle (?:it|for|the)\b|\b(?:run|execute) (?:the |this |a )?(?:script|command|code)\b|\bopen (?:the |a )?(?:browser|terminal)\b/i;
const LINK = /https?:\/\/[^\s<>"'`)\]}]+/gi;
const NAMED_FILE = /\]\((?!https?:|mailto:|#|\/)([^)\s]+)\)|(?<![\w/.-])((?:\.\/)?(?:references?|scripts?|assets?|templates?|examples?|evals?|resources?)\/[\w./-]*\w\.\w+)/gi;

const quote = (line: string) => withoutHidden(line).trim().slice(0, QUOTE);

/** What one piece of text holds, by line. `file` is null for the instructions. */
export function findingsIn(text: string, file: string | null, paths: ReadonlySet<string>): BrandSkillFinding[] {
  const out: BrandSkillFinding[] = [];
  const said = new Set<string>();
  const folder = file?.includes("/") ? file.slice(0, file.lastIndexOf("/") + 1) : "";
  text.split("\n").forEach((line, i) => {
    const add = (kind: BrandSkillFinding["kind"], words: string) => out.push({ kind, file, line: i + 1, text: words });
    if (hasHidden(line)) add("hidden", quote(line));
    if (COMMAND.test(line) || CODE_FENCE.test(line) || TOOL_NAME.test(line) || TOOL_ACT.test(line)) add("tool", quote(line));
    for (const m of line.matchAll(LINK)) {
      const url = m[0].replace(/[.,;:!?]+$/, "").slice(0, QUOTE);
      if (!said.has(url)) add("link", url);
      said.add(url);
    }
    for (const m of line.matchAll(NAMED_FILE)) {
      const named = (m[1] ?? m[2] ?? "").replace(/#.*$/, "").replace(/^\.\//, "");
      if (!named || said.has(named) || !/\.\w+$/.test(named)) continue;
      said.add(named);
      if (!paths.has(named) && !paths.has(`${folder}${named}`)) add("missing", named.slice(0, QUOTE));
    }
  });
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
export function checkSkill(skill: { description: string; instructions: string; settings: readonly string[]; files: readonly BrandSkillFile[]; fileFindings: readonly BrandSkillFinding[]; filesWhole: boolean }): SkillCheck {
  const paths = new Set(["SKILL.md", ...skill.files.map((f) => f.path)]);
  const lines = skill.instructions.split("\n");
  const scripts = skill.files
    .filter((f) => f.kind === "script")
    .map((f): BrandSkillFinding => {
      const at = lines.findIndex((l) => l.includes(f.path));
      return { kind: "script", file: null, line: at < 0 ? null : at + 1, text: f.path };
    });
  const settings = skill.settings.filter((s) => !PLAIN_SETTINGS.has(s)).map((s): BrandSkillFinding => ({ kind: "setting", file: null, line: null, text: s.slice(0, QUOTE) }));
  const hiddenWhen: BrandSkillFinding[] = hasHidden(skill.description) ? [{ kind: "hidden", file: null, line: null, text: quote(skill.description) }] : [];
  const own = [...scripts, ...hiddenWhen, ...findingsIn(skill.instructions, null, paths), ...settings];
  const all = [...own, ...skill.fileFindings];
  const look = scripts.length ? "cant_run" : all.some((f) => f.kind === "tool" || f.kind === "hidden" || f.kind === "missing") ? "needs_look" : "ready";
  return { look, whole: skill.filesWhole && own.length <= MAX_FINDINGS, findings: [...own.slice(0, MAX_FINDINGS), ...skill.fileFindings] };
}
