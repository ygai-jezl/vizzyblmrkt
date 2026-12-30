import { describe, expect, it } from "vitest";
import type { Tenant } from "@/lib/types/tenant";
import { isOwnOrVerifiedAddress } from "./policy";

/** A brand with these sending domains, each with how it stands. */
const brand = (domains: Record<string, "verified" | "pending">) =>
  ({ emailSenderConfig: { domains: Object.entries(domains).map(([domain, status]) => ({ domain, status })) } }) as unknown as Tenant;

describe("an address a brand may point its test emails at", () => {
  it("is the person's own, or on a domain the brand verified", () => {
    const tenant = brand({ "mail.fernhill.example": "verified", "harbour.example": "pending" });
    const may = (email: string, ownEmail?: string) => isOwnOrVerifiedAddress(email, { tenant, ownEmail });
    expect(may("Sam@Elsewhere.test", "sam@elsewhere.test")).toBe(true);
    // Anywhere on the domain it holds, whichever name it verified.
    for (const email of ["team@fernhill.example", " Team@Mail.Fernhill.example ", "team@shop.fernhill.example"]) expect(may(email), email).toBe(true);
    for (const email of ["team@harbour.example", "team@notfernhill.example", "team@example", "", "fernhill.example@", '"x@fernhill.example/"@elsewhere.test']) expect(may(email), email).toBe(false);
    expect(isOwnOrVerifiedAddress("team@fernhill.example", { tenant: null })).toBe(false);
  });

  it("is never a neighbour's, on a domain that is sold to anyone", () => {
    const tenant = brand({ "fernhill.uk.com": "verified" });
    expect(isOwnOrVerifiedAddress("team@mail.fernhill.uk.com", { tenant })).toBe(true);
    for (const email of ["someone@another-shop.uk.com", "someone@uk.com"]) expect(isOwnOrVerifiedAddress(email, { tenant }), email).toBe(false);
  });
});
