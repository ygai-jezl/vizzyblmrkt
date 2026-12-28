import { changeMailchimpConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { ResolvedMailchimpConfig } from "@/lib/mailchimp/types";
import { isConsentCheckEnabled } from "./flags";
import { retagBrand } from "./mailchimpRetag";

/**
 * Before a broadcast, when stops may be missing from the Mailchimp account it goes out from.
 * A stop is tagged only in the account in use when it happens, so one made while the brand was
 * disconnected, on another account, or on a key that had expired is missing from the one it sends
 * from now, and so is one Mailchimp didn't answer (stopsAreDue in mailchimpStop.ts). This brings that
 * account in line with the consent record (retagBrand), once.
 *
 * Throws when it couldn't, so the send waits and is tried again: nobody who stopped gets an email
 * because Mailchimp was busy.
 */
export async function catchUpStops(
  ctx: TenantContext,
  tenant: Pick<Tenant, "mailchimpConfig"> | null,
  config: ResolvedMailchimpConfig,
  deps: { db?: FirestoreLike; retag?: typeof retagBrand } = {},
): Promise<void> {
  const due = tenant?.mailchimpConfig?.stopsDue;
  if (!due || !isConsentCheckEnabled()) return;
  const counts = await (deps.retag ?? retagBrand)(ctx, { apply: true, config, db: deps.db });
  if (counts.failed) throw new Error("stop_catch_up:unreadable");
  // Still due, and nothing goes yet, when the account changed again or another stop missed Mailchimp
  // meanwhile.
  const done = await changeMailchimpConfig(
    ctx.tenantId,
    (now) => {
      if (now?.stopsDue !== due) return null;
      const { stopsDue: _done, ...rest } = now;
      return rest;
    },
    ...(deps.db ? [deps.db] : []),
  );
  if (!done) throw new Error("stop_catch_up:due_again");
}
