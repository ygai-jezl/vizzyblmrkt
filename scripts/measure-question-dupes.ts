/**
 * measure-question-dupes.ts: how close in meaning (cosine) the texts each meaning cut-off judges
 * come out, for every reader of the brand map family (scripts/lib/questionDupes.ts):
 *   - a proposed subject against one on the map (LOOKS_LIKE), a Google search against a subject
 *     (NEAR_SUBJECT), a question against a buying situation;
 *   - an article's question against kept notes (CANDIDATE_MIN_SIM) and open questions (OPEN_MIN_SIM);
 *   - a new question for the team against the same ask reworded and a different ask
 *     (DUP_QUESTION_SIM), and against a note that answers it and one that doesn't (DUP_NOTE_SIM);
 *   - a question against a competitor article that answers it, or one that doesn't (COVERED_SIM, MIN_SIM).
 * Prints each group's range and where a cut-off would separate them, on brand search's model
 * (gemini-embedding-001), each side embedded as brand search's indexer embeds it, with the reader's
 * task type (ADR-0025). Re-run it before changing a cut-off.
 *
 * Read only: it sends the made-up texts in scripts/lib/questionDupes.ts to the embedding model and
 * writes nothing. It costs under a cent. Vertex AI, or a Gemini API key on a laptop.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/measure-question-dupes.ts
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`).
 */

import { parseOperatorArgs } from "./lib/operatorCli";
import { GROUPS, measure, type Embedder } from "./lib/questionDupes";

const TOOL = "measure-question-dupes";
parseOperatorArgs(TOOL, process.argv.slice(2), [], []);

async function main() {
  const { embedForSearch } = await import("@/lib/agents/embeddings");
  const embed: Embedder = (items, task) => embedForSearch(items, "us", task === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT");
  console.log(`[${TOOL}] model=gemini-embedding-001 (brand search)`);
  for (const line of await measure(GROUPS, embed)) console.log(line);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
