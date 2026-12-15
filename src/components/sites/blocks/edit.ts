import type { ReactNode } from "react";

/**
 * How the editor draws a block's words in place (SITES_EDITOR_ENABLED). The blocks draw the public
 * page and the editor alike: with no `edit` they draw each field's words as text, exactly as
 * visitors see them; with `edit` each field becomes what the editor hands back for it. Pure, so the
 * public page stays drawn on the server with nothing extra sent to the browser.
 */

/** One field the editor can change in place. */
export interface FieldSpec {
  blockId: string;
  /** The field's path inside its block: `heading`, or `quotes.0.quote`. */
  path: string;
  value: string;
  /** Its name, for its label. */
  label: string;
  /** The most characters it takes. */
  max: number;
  /** Whether it keeps line breaks. */
  multiline: boolean;
}

/** What to draw in a field's place while editing. */
export type BlockEdit = (field: FieldSpec) => ReactNode;

/** A field's words, or the editor's field for it. */
export function fieldOf(edit: BlockEdit | undefined, spec: FieldSpec): ReactNode {
  return edit ? edit(spec) : spec.value;
}
