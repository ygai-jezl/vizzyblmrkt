import type { CanvasKind } from "../types";
import { authorListEntries } from "./listEntries";

/**
 * The `list_entry` canvas kind (LISTS_VIZZY_ENABLED, piece E): a move of the person in view to
 * another stage of a list they are in, shown on their page among Vizzy's suggestions and in Review,
 * which an admin confirms, dismisses or undoes. The same author as `list_entries`, with `moveTo`.
 */
export const listEntryCanvasKind: CanvasKind<"list_entry"> = {
  kind: "list_entry",
  label: "A move to another stage of a list, suggested",
  authorDraft: (args) => authorListEntries(args),
};
