import { isSearchIndexEnabled } from "@/lib/search/flags";
import { indexInBackground, removeFromIndex, removeInBackground } from "@/lib/search/indexer";
import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStub } from "@/lib/search/types";
import type { TenantContext } from "@/lib/tenant/types";
import { isRaiseApplicationsEnabled } from "./flags";
import { applicationHref } from "./paths";
import type { RaiseApplication } from "./types";

/**
 * Applications in brand search (kind raise_application, "Application"): one part per question, its
 * words and the answer kept now, so "what did we say about our competitors" finds the answer the team
 * wrote. A save writes through straight away; a delete takes it out. Off (RAISE_APPLICATIONS_ENABLED
 * or the index), nothing is written, and the sweep lists none, so it removes any that were indexed.
 *
 * An answer held out of brand search (`capHeld`, decided when it was saved: it held one of the
 * brand's cap table figures, or the cap table couldn't be read to tell) is indexed as its question
 * only, whatever the switch or the question's words say later: brand search answers the whole brand
 * and Vizzy's other work, which never check the cap table's grants. The flag goes only with a change
 * to the answer. A name held by the same rule (`capNameHeld`) is titled "Application", never the name.
 */

type Ctx = Pick<TenantContext, "tenantId" | "region">;
type Searchable = Pick<RaiseApplication, "id" | "name" | "version" | "questions" | "capNameHeld">;

/** The title brand search gives an application whose name holds a cap table figure (`capNameHeld`): never the name. */
export const HELD_NAME_TITLE = "Application";

/** The application as a search source: one part per question. Pure. */
export function applicationSource(a: Searchable): SearchSource {
  const url = applicationHref(a.id);
  return {
    kind: "raise_application",
    ref: a.id,
    title: a.capNameHeld ? HELD_NAME_TITLE : a.name,
    body: "",
    url,
    parts: a.questions.map((q, i) => ({
      title: `Question ${i + 1}: ${q.q}`.slice(0, 200),
      text: (q.capHeld ? [q.q] : [q.q, q.answer ?? ""]).filter(Boolean).join("\n"),
      url,
    })),
  };
}

/** An application's version in brand search: it changes on every save, and says when an answer is held out, so an entry indexed before the flag is indexed again. */
export const applicationVersion = (a: Searchable): string =>
  contentHash(
    "raise_application",
    a.id,
    String(a.version),
    a.name,
    ...(a.questions.some((q) => q.capHeld) ? ["cap_held"] : []),
    ...(a.capNameHeld ? ["cap_name_held"] : []),
  );

/** The sweep's view of an application. */
export function applicationStub(a: Searchable): SearchStub {
  return { kind: "raise_application", ref: a.id, version: applicationVersion(a), load: async () => applicationSource(a) };
}

/**
 * An application was saved: index it after the response. Never breaks the save. When the save held
 * words brand search may have indexed (`heldIndexed`, capHeldIndexed), the application's old entry is
 * dropped first, before the response, so an embedding that fails after it leaves the questions only
 * or nothing, never those words; the scheduled check indexes it again. That costs the save one
 * removal, only when a hold is new.
 */
export async function indexApplicationAfterSave(ctx: Ctx, a: Searchable, heldIndexed = false): Promise<void> {
  if (!isRaiseApplicationsEnabled() || !isSearchIndexEnabled()) return;
  if (heldIndexed) await removeFromIndex(ctx, "raise_application", a.id);
  indexInBackground(ctx, applicationSource(a), applicationVersion(a));
}

/** An application was deleted: take it out of the index. */
export function removeApplicationAfterDelete(ctx: Ctx, id: string): void {
  if (!isSearchIndexEnabled()) return;
  removeInBackground(ctx, "raise_application", id);
}
