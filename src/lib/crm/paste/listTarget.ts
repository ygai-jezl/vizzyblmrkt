import { z } from "zod";
import { PASTE_LIMITS } from "./parse";

/**
 * "Add them to a list" (piece E, LISTS_ENABLED) on a pasted card: the list and the stage its rows
 * join, and the record ids (ids only, never a cell) of rows already in People or Companies, which
 * join it too. Both card shapes that carry a list use these: version 2, and the keep-all shape
 * (version 3, PASTE_KEEP_ALL_ENABLED). A list never adds consent and never sends.
 */
export const PasteListTarget = z.object({ listId: z.string().regex(/^lst_[a-z0-9]{12}$/), stage: z.string().regex(/^opt_[a-z0-9]{8}$/).nullable() });

/** Rows already here that join the list: person and company record ids. */
export const PasteExistingIds = z.array(z.string().regex(/^(ct_[0-9a-f]{40}|co_[0-9a-f]{16,64})$/)).max(PASTE_LIMITS.rows);
