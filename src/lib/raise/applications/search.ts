import { after } from "next/server";
import { isSearchIndexEnabled } from "@/lib/search/flags";
import { indexSource, removeFromIndex, removeInBackground } from "@/lib/search/indexer";
import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStore, SearchStub } from "@/lib/search/types";
import { searchStoreFor } from "@/lib/tenant/searchIndex";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { isRaiseApplicationsEnabled } from "./flags";
import { applicationHref } from "./paths";
import { readApplication } from "./store";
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

/** The index's store methods that write an application's entry: each waits on latestWins. */
const WRITES = new Set<string | symbol>(["putSource", "putManifest", "stampManifest"]);

/**
 * The index's store for one save's write, latest wins: a write lands only while the application as
 * stored now (`latest`) is no newer than the one it was built from, and holds nothing the write
 * would show, an answer's words or the name. So an earlier save's write that finishes after a later
 * save held its words (and dropped the entry) is skipped, as is any write when the stored
 * application can't be read: the scheduled check indexes it then.
 */
export function latestWins(store: SearchStore, a: Searchable, latest: () => Promise<Searchable | null>): SearchStore {
  const source = applicationSource(a);
  const shown = [source.title, ...(source.parts ?? []).map((p) => p.text)].join("\n");
  const stale = async (): Promise<boolean> => {
    const now = await latest().catch(() => null);
    if (!now || now.version > a.version) return true;
    if (now.capNameHeld && source.title === now.name) return true;
    return now.questions.some((q) => q.capHeld === true && !!q.answer?.trim() && shown.includes(q.answer.trim()));
  };
  return new Proxy(store, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver) as unknown;
      if (typeof value !== "function") return value;
      if (!WRITES.has(key)) return value.bind(target);
      return async (...args: unknown[]) => ((await stale()) ? undefined : value.apply(target, args));
    },
  });
}

/** After the response where there is one, else now: never awaited, never throws. */
function afterResponse(task: () => Promise<unknown>): void {
  const run = () => task().catch(() => undefined);
  try {
    after(run);
  } catch {
    void run();
  }
}

export interface IndexAfterSaveDeps {
  db?: FirestoreLike;
  /** The index's store (tests). */
  store?: SearchStore;
}

/**
 * An application was saved: index it after the response, latest wins (latestWins). Never breaks the
 * save. When the save held words brand search may have indexed (`heldIndexed`, capHeldIndexed), the
 * application's old entry is dropped first, before the response, so an embedding that fails after it
 * leaves the questions only or nothing, never those words. A removal that fails is tried once more;
 * if that fails too, the entry keeps the version of the save before, which never matches this one
 * (applicationVersion changes on every save), so the scheduled check indexes it again. That costs the
 * save one removal, only when a hold is new.
 */
export async function indexApplicationAfterSave(ctx: TenantContext, a: Searchable, heldIndexed = false, deps: IndexAfterSaveDeps = {}): Promise<void> {
  if (!isRaiseApplicationsEnabled() || !isSearchIndexEnabled()) return;
  const store = deps.store ?? searchStoreFor(ctx);
  if (heldIndexed && (await removeFromIndex(ctx, "raise_application", a.id, { store })) === "failed" && (await removeFromIndex(ctx, "raise_application", a.id, { store })) === "failed") {
    console.warn("[search] an application's held words couldn't be removed; the scheduled check indexes it again:", a.id);
  }
  const guarded = latestWins(store, a, () => readApplication(ctx, a.id, { db: deps.db }));
  afterResponse(() => indexSource(ctx, applicationSource(a), { version: applicationVersion(a), store: guarded }));
}

/** An application was deleted: take it out of the index. */
export function removeApplicationAfterDelete(ctx: Ctx, id: string): void {
  if (!isSearchIndexEnabled()) return;
  removeInBackground(ctx, "raise_application", id);
}
