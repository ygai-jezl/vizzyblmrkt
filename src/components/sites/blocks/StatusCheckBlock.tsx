import type { ReactNode } from "react";
import { BLOCK_LIMITS, type StatusCheckBlock as StatusCheck } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";
import { INERT } from "./inert";

const F = SITE_EDITOR_WORDS.fields;

/**
 * Check your place, open on the page: a heading, a line, then today's status check (its route and
 * reCAPTCHA as they are), which shows the person's place on the screen. The Waitlist block leaves
 * out its own link to it while this block shows. While editing, the form is there to see but can't
 * be used, as the Waitlist's: it works on the live page and in Preview.
 */
export function StatusCheckBlock({ block, edit, children }: { block: StatusCheck; edit?: BlockEdit; children: ReactNode }) {
  const heading = block.heading || edit;
  return (
    <section className="ygp-status" aria-labelledby={heading ? "ygp-status" : undefined}>
      {heading ? (
        <h2 id="ygp-status" className="ygp-h2">
          {fieldOf(edit, { blockId: block.id, path: "heading", value: block.heading, label: F.sectionHeading, max: BLOCK_LIMITS.shortHeading, multiline: false })}
        </h2>
      ) : null}
      {block.line || edit ? <p className="ygp-sub">{fieldOf(edit, { blockId: block.id, path: "line", value: block.line, label: F.sectionLine, max: BLOCK_LIMITS.shortLine, multiline: true })}</p> : null}
      {edit ? (
        <div {...INERT} title={SITE_EDITOR_WORDS.formNote}>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}
