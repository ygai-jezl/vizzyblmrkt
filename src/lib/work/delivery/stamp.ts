/**
 * The `Work task:` line in a pull request's description, which names the Work tasks the pull request
 * does (.github/pull_request_template.md, and the line agentGuide.ts asks coding agents to write).
 * Pure: the delivery reader runs it on the description it just read, keeps only the refs, and drops
 * the description.
 */

/** How much of a description is looked at. GitHub caps a description at 65,536 characters. */
const MAX_BODY = 65_536;
/** At most this many refs from one description. */
const MAX_REFS = 20;
/** A task's ref, as refOf reads one (agentApi.ts): 1 to 6 digits, at least 1, with an optional #. */
const REF = /^#?(\d{1,6})$/;
const LINE = /^\s*work task\s*:(.*)$/i;

/** The description with every HTML comment taken out, an unclosed one to the end. */
function withoutComments(body: string): string {
  return body.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
}

/**
 * The task refs every `Work task:` line names, in the order written, each once. Several per line
 * are allowed (`Work task: 41, #42 and 43`); a line stops at the first word that isn't a ref. The
 * template's own comment, left in, names none.
 */
export function stampedRefs(body: string | null | undefined): number[] {
  if (typeof body !== "string" || !body) return [];
  const refs: number[] = [];
  for (const line of withoutComments(body.slice(0, MAX_BODY)).split(/\r\n|\r|\n/)) {
    const m = LINE.exec(line);
    if (!m) continue;
    for (const word of (m[1] ?? "").split(/[\s,;&]+/)) {
      if (!word || word.toLowerCase() === "and") continue;
      const r = REF.exec(word);
      if (!r) break;
      const n = Number(r[1]);
      if (n >= 1 && !refs.includes(n)) refs.push(n);
      if (refs.length >= MAX_REFS) return refs;
    }
  }
  return refs;
}

/** Whether the description names this task's ref on a `Work task:` line. */
export function isStamped(body: string | null | undefined, ref: number): boolean {
  return stampedRefs(body).includes(ref);
}
