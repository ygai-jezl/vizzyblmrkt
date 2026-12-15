import type { ReactNode } from "react";
import { BLOCK_LIMITS, type WaitlistBlock as Waitlist } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS } from "@/lib/sites/words";
import { fieldOf, type BlockEdit } from "./edit";

const F = SITE_EDITOR_WORDS.fields;

/**
 * The Waitlist block: its heading and line, any line the idea's status adds, then the form from
 * today's sign-up page (or You're in, the closed state, or Get started), drawn by the caller. While
 * editing, the form is there to see but can't be used: it works on the live page and in Preview.
 */
export function WaitlistBlock({ block, notes, children, edit }: { block: Waitlist; notes: string[]; children: ReactNode; edit?: BlockEdit }) {
  return (
    <section id="join" className="ygp-waitlist" aria-labelledby="ygp-join">
      <h2 id="ygp-join" className="ygp-h2">
        {fieldOf(edit, { blockId: block.id, path: "heading", value: block.heading, label: F.waitlistHeading, max: BLOCK_LIMITS.waitlistHeading, multiline: false })}
      </h2>
      {block.line || edit ? (
        <p className="ygp-waitlist-line">{fieldOf(edit, { blockId: block.id, path: "line", value: block.line, label: F.waitlistLine, max: BLOCK_LIMITS.waitlistLine, multiline: true })}</p>
      ) : null}
      {notes.map((n) => (
        <p key={n} className="ygp-note">
          {n}
        </p>
      ))}
      {edit ? (
        <div {...({ inert: "" } as Record<string, string>)} title={SITE_EDITOR_WORDS.formNote}>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  );
}
