import type { ConsentBasisKind } from "@/lib/ontology/consent";
import type { ProductUser } from "@/lib/types/productUser";

/**
 * What a product user's own state says about product email (piece F): granted with a basis while
 * the product sends a basis other than none (after the free-mail check) and they haven't
 * unsubscribed in the product; withdrawn once either stops. Pure.
 */
export type ProductConsentChange = { state: "granted"; basis: ConsentBasisKind; how: "your_app" } | { state: "withdrawn"; how: "unsubscribed_in_app" | "no_basis" };

type Said = ProductConsentChange | null;

/** What a product user's state says now, or null when the product said nothing. */
export function productConsentState(user: Pick<ProductUser, "status" | "consent" | "subscribed"> | null | undefined): Said {
  if (!user || user.status !== "active") return null;
  const basis = user.consent?.basis;
  const has = !!basis && basis !== "none";
  if (has && user.subscribed !== false) return { state: "granted", basis: basis as ConsentBasisKind, how: "your_app" };
  if (user.subscribed === false && (has || user.consent)) return { state: "withdrawn", how: "unsubscribed_in_app" };
  if (user.consent) return { state: "withdrawn", how: "no_basis" };
  return null;
}

/**
 * The change a write made, or null when the record has nothing new to keep: the same state and
 * basis, or a first write that grants nothing (that is never agreed, not a withdrawal). Consent
 * taken away after a grant is a withdrawal.
 */
export function productConsentChange(
  before: Pick<ProductUser, "status" | "consent" | "subscribed"> | null | undefined,
  after: Pick<ProductUser, "status" | "consent" | "subscribed"> | null | undefined,
): ProductConsentChange | null {
  const was = productConsentState(before);
  const now = productConsentState(after) ?? (was?.state === "granted" && after?.status === "active" ? ({ state: "withdrawn", how: "no_basis" } as const) : null);
  if (!now) return null;
  if (!was) return now.state === "granted" ? now : null;
  if (was.state !== now.state) return now;
  if (now.state === "granted" && was.state === "granted" && was.basis !== now.basis) return now;
  return null;
}
