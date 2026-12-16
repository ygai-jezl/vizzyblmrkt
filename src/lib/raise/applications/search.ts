import { isSearchIndexEnabled } from "@/lib/search/flags";
import { indexInBackground, removeInBackground } from "@/lib/search/indexer";
import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStub } from "@/lib/search/types";
import type { TenantContext } from "@/lib/tenant/types";
import { asksAboutMoney } from "@/lib/raise/capTable/asks";
import { isCapTableSearchHeld } from "@/lib/raise/capTable/flags";
import { isRaiseApplicationsEnabled } from "./flags";
import { applicationHref } from "./paths";
import type { RaiseApplication } from "./types";

/**
 * Applications in brand search (kind raise_application, "Application"): one part per question, its
 * words and the answer kept now, so "what did we say about our competitors" finds the answer the team
 * wrote. A save writes through straight away; a delete takes it out. Off (RAISE_APPLICATIONS_ENABLED
 * or the index), nothing is written, and the sweep lists none, so it removes any that were indexed.
 *
 * While the cap table is in the Raise kit (isCapTableSearchHeld), a question about rounds, money
 * raised or valuation is indexed without its answer, which may hold a cap table figure: brand search
 * answers the whole brand and Vizzy's other work, which never check the cap table's grants. The
 * version follows the switch, so turning it on or off indexes every application again.
 */

type Ctx = Pick<TenantContext, "tenantId" | "region">;
type Searchable = Pick<RaiseApplication, "id" | "name" | "version" | "questions">;

/** The application as a search source: one part per question. Pure. */
export function applicationSource(a: Searchable): SearchSource {
  const url = applicationHref(a.id);
  const held = isCapTableSearchHeld();
  return {
    kind: "raise_application",
    ref: a.id,
    title: a.name,
    body: "",
    url,
    parts: a.questions.map((q, i) => ({
      title: `Question ${i + 1}: ${q.q}`.slice(0, 200),
      text: (held && asksAboutMoney(q.q) ? [q.q] : [q.q, q.answer ?? ""]).filter(Boolean).join("\n"),
      url,
    })),
  };
}

/** An application's version in brand search: it changes on every save, and when money answers start or stop being held out. */
export const applicationVersion = (a: Searchable): string => contentHash("raise_application", a.id, String(a.version), a.name, ...(isCapTableSearchHeld() ? ["cap_table_held"] : []));

/** The sweep's view of an application. */
export function applicationStub(a: Searchable): SearchStub {
  return { kind: "raise_application", ref: a.id, version: applicationVersion(a), load: async () => applicationSource(a) };
}

/** An application was saved: index it after the response. Never slows or breaks the save. */
export function indexApplicationAfterSave(ctx: Ctx, a: Searchable): void {
  if (!isRaiseApplicationsEnabled() || !isSearchIndexEnabled()) return;
  indexInBackground(ctx, applicationSource(a), applicationVersion(a));
}

/** An application was deleted: take it out of the index. */
export function removeApplicationAfterDelete(ctx: Ctx, id: string): void {
  if (!isSearchIndexEnabled()) return;
  removeInBackground(ctx, "raise_application", id);
}
