import { V2_LIMITS } from "@/lib/connect/v2/contract";
import type { BuilderPromptInput } from "./types";

/**
 * The parts every builder's prompt says the same way (Work task 85): the numbered steps, the product's
 * own steps and facts from its catalog, and what YouGrow answers. The rest is each builder's own.
 */

/** Collects a prompt's lines, numbering its steps: each says what to do, then how to tell it's done. */
export function promptLines() {
  const lines: string[] = [];
  let n = 0;
  return {
    push: (...l: string[]) => void lines.push(...l),
    step: (title: string, body: readonly string[], done: string) => {
      n += 1;
      lines.push("", `#### ${n}. ${title}`, ...body, `Done: ${done}`);
    },
    text: () => lines.join("\n"),
  };
}

/** Said under every prompt's opening: how to follow the steps. */
export const HOW_TO_FOLLOW =
  "Follow these steps in order. A step is done only when its check passes. If a check fails, stop and show me what happened. A step that says **Ask me** needs me.";

const proposal = (kind: "step" | "fact", productName: string) =>
  `These ${kind} ids are **proposals** from YouGrow, not ${productName}'s accepted catalog. Before building against them, I accept or edit them in YouGrow → Products → ${productName} → Catalog and copy this prompt again, so the ids match.`;

/** The catalog's steps and facts with their exact ids; none when the product has neither, so the prompt leaves that step out. */
export function catalogLines(p: Pick<BuilderPromptInput, "productName" | "steps" | "facts" | "proposed">): string[] {
  const body: string[] = [];
  if (p.steps.length) {
    if (p.proposed?.steps) body.push(proposal("step", p.productName));
    body.push(
      "Steps, under `steps`, each the ISO 8601 time it was done (use these exact ids):",
      ...p.steps.map((s) => `- \`${s.id}\`: ${s.label}${s.completion ? `, done when ${s.completion}` : ""}${s.per ? `. Per ${s.per}: in each ${s.per}'s \`entities\` entry` : ""}`),
    );
  }
  if (p.facts.length) {
    if (p.proposed?.facts) body.push(proposal("fact", p.productName));
    body.push(
      "Facts, under `facts`, each the latest value (ids must match exactly):",
      ...p.facts.map(
        (f) =>
          `- \`${f.id}\`: ${f.label}${f.unit ? ` (${f.unit})` : ""}${f.date ? ". A date: send the date itself as text, never a count of days" : ""}${f.appliesWhen ? `. Only for ${f.appliesWhen}: leave it out for the rest, never 0` : ""}${f.per ? `. Per ${f.per}: in each ${f.per}'s \`entities\` entry` : ""}`,
      ),
    );
  }
  return body;
}

/** The ground rules about YouGrow's API, last in every prompt. */
export const API_RULES = [
  "- Fields YouGrow doesn't know are refused, so send only the ones above and in the guide.",
  `- Answers: \`200\` with \`applied\` true, or false for an older write (not an error); \`400\` means fix the body; \`401\` a wrong key id or secret; \`429\` wait and try again. At most ${V2_LIMITS.maxBatch} people in one batch call.`,
] as const;
