import type { BrandSkillFile, BrandSkillFinding, BrandSkillLook } from "@/lib/types/brandSkill";

/** What the check marked in a skill, in words, for the import screen and the skill's own page. */

export const LOOK_LABEL: Record<BrandSkillLook, string> = { ready: "Ready", needs_look: "Needs a look", cant_run: "Can't fully run" };

const LOOK_LINE: Record<BrandSkillLook, string> = {
  ready: "Nothing in it looks like it needs a tool or a missing file.",
  needs_look: "Some lines may not work here. Read them before you turn it on.",
  cant_run: "It comes with scripts. YouGrow keeps them for export and never runs them.",
};

function where(f: BrandSkillFinding): string {
  const line = f.line === null ? "" : `line ${f.line}`;
  const all = [f.file, line].filter(Boolean).join(", ");
  return all.charAt(0).toUpperCase() + all.slice(1);
}

function says(f: BrandSkillFinding, writersOn = false): string {
  const at = where(f);
  switch (f.kind) {
    case "script":
      return `Won't run here: ${f.text}${f.line === null ? "" : `. The skill mentions it on line ${f.line}`}`;
    case "tool":
      return `${at} may ask for a tool or command Vizzy doesn't have: “${f.text}”${writersOn ? ". Writers skip this line." : ""}`;
    case "hidden":
      return `${at || "Its name or “Use when”"} has characters you can't see. Vizzy is never given them: “${f.text}”`;
    case "missing":
      return `${at} names a file that isn't in the skill: ${f.text}`;
    case "setting":
      return `Kept for export, not used here: the setting “${f.text}”`;
    case "link":
      return `${at}: ${f.text}`;
  }
}

/** `writersOn`: writers follow skills too, and have no tools at all (BRAND_SKILLS_WRITERS_ENABLED). */
export function BrandSkillCheck({ look, whole, findings, writersOn = false }: { look: BrandSkillLook; whole: boolean; findings: BrandSkillFinding[]; writersOn?: boolean }) {
  const lines = findings.filter((f) => f.kind !== "link");
  const links = findings.filter((f) => f.kind === "link");
  return (
    <section aria-label="What to look at" className="space-y-2 rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800">
      <p>
        <span className="font-medium">{LOOK_LABEL[look]}.</span> {LOOK_LINE[look]}
      </p>
      {whole ? null : <p className="text-red-700 dark:text-red-300">There is more to look at than this list can show, so this skill can&rsquo;t be turned on. Make its instructions shorter, or import it again with fewer files.</p>}
      {lines.length ? (
        <ul className="list-disc space-y-1 pl-5 break-words">
          {lines.map((f, i) => (
            <li key={i}>{says(f, writersOn)}</li>
          ))}
        </ul>
      ) : null}
      {links.length ? (
        <details>
          <summary className="cursor-pointer text-neutral-600 dark:text-neutral-300">
            {links.length} web {links.length === 1 ? "address" : "addresses"} in it
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 break-all">
            {links.map((f, i) => (
              // Shown as text, never as a link to press.
              <li key={i}>{says(f)}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

const KIND: Record<BrandSkillFile["kind"], string> = { text: "text", script: "script, won't run", test: "test, kept", other: "kept for export" };
const size = (n: number) => (n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function BrandSkillFiles({ files, outside = 0 }: { files: Array<Pick<BrandSkillFile, "path" | "size" | "kind">>; outside?: number }) {
  if (!files.length && !outside) return null;
  return (
    <div className="space-y-1 text-sm">
      {files.length ? (
        <details>
          <summary className="cursor-pointer">
            {files.length} {files.length === 1 ? "file comes" : "files come"} with it
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5 break-all text-neutral-600 dark:text-neutral-300">
            {files.map((f) => (
              <li key={f.path}>
                {f.path} <span className="text-neutral-500 dark:text-neutral-400">{`· ${size(f.size)} · ${KIND[f.kind]}`}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {outside ? (
        <p className="text-neutral-500 dark:text-neutral-400">
          {outside} {outside === 1 ? "file" : "files"} outside the skill&rsquo;s folder {outside === 1 ? "is" : "are"} left out.
        </p>
      ) : null}
    </div>
  );
}
