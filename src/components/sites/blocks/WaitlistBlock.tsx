import type { ReactNode } from "react";
import type { WaitlistBlock as Waitlist } from "@/lib/sites/blocks/schema";

/**
 * The Waitlist block: its heading and line, any line the idea's status adds, then the form from
 * today's sign-up page (or You're in, the closed state, or Get started), drawn by the caller.
 */
export function WaitlistBlock({ block, notes, children }: { block: Waitlist; notes: string[]; children: ReactNode }) {
  return (
    <section id="join" className="ygp-waitlist" aria-labelledby="ygp-join">
      <h2 id="ygp-join" className="ygp-h2">
        {block.heading}
      </h2>
      {block.line ? <p className="ygp-waitlist-line">{block.line}</p> : null}
      {notes.map((n) => (
        <p key={n} className="ygp-note">
          {n}
        </p>
      ))}
      {children}
    </section>
  );
}
