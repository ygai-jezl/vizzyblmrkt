import { isSearchIndexEnabled } from "@/lib/search/flags";
import { indexInBackground, removeInBackground } from "@/lib/search/indexer";
import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStub } from "@/lib/search/types";
import type { TenantContext } from "@/lib/tenant/types";
import { FIELD_TYPE_LABEL } from "@/lib/types/recordField";
import { liveListFields, liveStages, type ListDefinition } from "@/lib/types/list";
import { isListsEnabled } from "./flags";
import { STAGE_ROLE_LABEL } from "./stages";
import { HOLDS } from "./words";

/**
 * Lists in brand search (kind `list`, "List", piece E): a list's name, what it is for, people or
 * companies, its stage names and its field labels, linking to the list. It holds no people and no
 * values: a list is found by what it is about, never by who is in it. Written through on save; an
 * archived list leaves search. Off (LISTS_ENABLED or the index), nothing is written, and the sweep
 * lists no lists, so it removes any that were indexed.
 */

type Ctx = Pick<TenantContext, "tenantId" | "region">;

export const listUrl = (id: string) => `/admin/crm/lists/${id}`;

/** A list as a search source: words about the list only. Pure. */
export function listSource(list: ListDefinition): SearchSource {
  const stages = liveStages(list).map((s) => `${s.label} (${STAGE_ROLE_LABEL[s.role]})`);
  const fields = liveListFields(list).map((f) => `${f.label} (${FIELD_TYPE_LABEL[f.type]})`);
  const body = [
    list.description ?? "",
    `Holds ${HOLDS[list.object].toLowerCase()}.`,
    stages.length ? `Stages: ${stages.join(", ")}.` : "",
    fields.length ? `Fields: ${fields.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return { kind: "list", ref: list.key, title: list.label, body, url: listUrl(list.key) };
}

/** A list's version in brand search: it changes with every save. */
export const listVersion = (list: ListDefinition): string => contentHash("list", list.key, String(list.version), list.label);

/** The sweep's view of a list: its version changes with every save. */
export function listStub(list: ListDefinition): SearchStub {
  return { kind: "list", ref: list.key, version: listVersion(list), load: async () => listSource(list) };
}

/**
 * A list was saved: index it after the response, with the version the sweep reads, or take it out
 * once archived. Never slows or breaks the save.
 */
export function indexListAfterSave(ctx: Ctx, list: ListDefinition): void {
  if (!isListsEnabled() || !isSearchIndexEnabled()) return;
  if (list.archivedAt) removeInBackground(ctx, "list", list.key);
  else indexInBackground(ctx, listSource(list), listVersion(list));
}
