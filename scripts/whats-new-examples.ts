/**
 * whats-new-examples.ts: run What's new's sorter, writer and meaning check (Work task 39) over the
 * twelve made-up pull requests in src/lib/whatsNew/testing/examples.ts, and print each verdict
 * beside the one we expect, then the lines and their checks. By hand only, never on a schedule: it
 * spends a few Gemini calls on the project you point it at. Nothing is read from or written to
 * Firestore, and no brand is involved: the made-up pull requests are all it sends.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-dev-project> npx tsx scripts/whats-new-examples.ts
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`), as the app's
 * Gemini on Vertex uses. Tokens are printed, not counted to any brand.
 */

import type { AiUsage } from "@/lib/agents/gemini";

const TOOL = "whats-new-examples";

async function main() {
  const project = process.env.GOOGLE_CLOUD_PROJECT ?? "";
  if (!project || project.startsWith("demo-")) {
    console.error(`[${TOOL}] Set GOOGLE_CLOUD_PROJECT to a real project with Gemini on Vertex (not a demo-* emulator project).`);
    process.exit(2);
  }
  const { WHATS_NEW_EXAMPLES } = await import("@/lib/whatsNew/testing/examples");
  const { presortFiles, presortPull } = await import("@/lib/whatsNew/presort");
  const { candidatesFrom } = await import("@/lib/whatsNew/candidates");
  const { analysePulls } = await import("@/lib/whatsNew/analyse");
  const { changesToWrite, writeLines } = await import("@/lib/whatsNew/write");
  const { checkMeaning } = await import("@/lib/whatsNew/meaning");
  const { knownNames, vocabularyOf } = await import("@/lib/whatsNew/vocabulary");

  let tokens = 0;
  const usage: AiUsage = {
    check: async () => null,
    recordModel: async (t) => {
      tokens += typeof t === "number" ? t : Object.values(t).reduce((a: number, b) => a + (typeof b === "number" ? b : 0), 0);
    },
    recordSearches: async () => undefined,
    recordImages: async () => undefined,
  };

  console.log(`[${TOOL}] project=${project}: ${WHATS_NEW_EXAMPLES.length} made-up pull requests`);
  const left = WHATS_NEW_EXAMPLES.filter((e) => {
    const code = presortPull(e.pull, null) ?? presortFiles(e.pull.files);
    if (code) console.log(`  code   ${code.kind.padEnd(11)} (${code.reason}) expected ${e.expect.kind} by ${e.expect.by}: ${e.pull.title}`);
    return !code;
  });
  const cands = candidatesFrom(
    left.map((e) => e.pull),
    ["example.com"],
  );
  const vocabulary = vocabularyOf({ name: "Acme Reports", catalog: { events: [], traits: [], facts: [], entityKinds: [], onboardingSteps: [], glossary: [] } }, null);
  const analysis = await analysePulls(cands, vocabulary, { usage });
  let right = 0;
  for (const e of left) {
    const c = cands.find((x) => x.number === e.pull.number)!;
    const v = analysis.verdicts[c.ref]!;
    const ok = v.kind === e.expect.kind && v.off === (e.expect.off ?? false);
    if (ok) right++;
    console.log(`  ${ok ? "ok  " : "MISS"}   ${v.kind.padEnd(11)}${v.off ? " off" : ""} expected ${e.expect.kind}${e.expect.off ? " off" : ""}: ${e.pull.title}`);
    if (v.evidence) console.log(`         backed by: ${v.evidence}`);
  }
  console.log(`[${TOOL}] sorted ${right} of ${left.length} as expected; groups: ${JSON.stringify(analysis.groups)}${analysis.sorted ? "" : " (the model couldn't sort them)"}`);

  const changes = changesToWrite(cands, analysis);
  const written = await writeLines(changes, cands, { vocabulary, heading: "What's new" }, { usage });
  if (!written) {
    console.log(`[${TOOL}] the writer gave no answer`);
  } else {
    const checked = await checkMeaning(written.lines, cands, { names: knownNames(vocabulary), language: "en" }, { usage });
    for (const l of checked) {
      console.log(`  ${l.check.padEnd(10)} [${l.refs.join(", ")}] ${l.title}: ${l.text}`);
      if (l.problems.length || l.note) console.log(`             ${l.problems.join(", ")} ${l.note}`.trimEnd());
      if (l.original) console.log(`             was: ${l.original.title}: ${l.original.text}`);
    }
    console.log(`[${TOOL}] ${checked.length} lines for ${changes.length} changes, ${written.uncited} uncited dropped`);
  }
  console.log(`[${TOOL}] tokens used: ${tokens.toLocaleString("en-US")}`);
}

main().catch((err) => {
  console.error(`[${TOOL}] failed:`, err instanceof Error ? err.message : err);
  process.exit(1);
});
