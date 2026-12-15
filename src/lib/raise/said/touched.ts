import type { RaiseFields } from "@/lib/raise/pipeline/fields";

/**
 * Whether a person's record shows contact before any message kept to them (RAISE_MESSAGE_HISTORY_ENABLED):
 * a Last touch, a Deck sent, or a Stage past the first. Then the oldest message kept is never called
 * their first message. One rule for I sent it (./sent.ts) and for two records of one person joined
 * (src/lib/tenant/personMessages.ts). Pure and client safe.
 */
export function touchedOn(rf: RaiseFields, values: Readonly<Record<string, unknown>>): boolean {
  const lastTouch = rf.byPreset["raise.last_touch"];
  const deckSent = rf.byPreset["raise.deck_sent"];
  if ((lastTouch && values[lastTouch.key]) || (deckSent && values[deckSent.key])) return true;
  if (!rf.stage) return false;
  const current = values[rf.stage.field.key];
  if (typeof current !== "string" || !current) return false;
  const at = rf.stage.options.find((o) => o.optionId === current);
  return (at?.role ?? "active") !== "open";
}
