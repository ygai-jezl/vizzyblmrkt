import { describe, expect, it } from "vitest";
import type { Header } from "next/dist/lib/load-custom-routes";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import nextConfig from "../../next.config";

/**
 * An investor updates list's page (RAISE_UPDATES_ENABLED, id "ul-" and 20 letters and digits) and a
 * sign-up link's (SIGNUP_LINKS_ENABLED) are kept out of search by header as well as by their page tag,
 * and never send their address on. Other launch pages keep their own headers.
 */

async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = (await nextConfig.headers!()) as Header[];
  const out: Record<string, string> = {};
  for (const rule of rules) if (buildCustomRoute("header", rule, "", false).match(path) !== false) for (const h of rule.headers) out[h.key] = h.value;
  return out;
}

describe("the headers of a page only its link opens", () => {
  it.each([
    ["/waitlist/ul-abcdefghij0123456789", "no-referrer"],
    ["/waitlist/ul-abcdefghij0123456789/confirm", "no-referrer"],
    // Which site it is on, never the path: people sign in to Google here.
    ["/start/abcdefghij0123456789abcdefghij0123456789", "strict-origin"],
  ])("keeps %s out of search, and to itself", async (path, referrer) => {
    const h = await headersFor(path);
    expect(h["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect(h["Referrer-Policy"]).toBe(referrer);
  });

  it.each(["/waitlist/camp1", "/waitlist/ul-short", "/waitlist/early-access-ul-abcdefghij0123456789"])("leaves %s as it was", async (path) => {
    expect(await headersFor(path)).not.toHaveProperty("X-Robots-Tag");
  });
});
