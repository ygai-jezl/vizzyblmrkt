import { describe, expect, it } from "vitest";
import type { Header } from "next/dist/lib/load-custom-routes";
import { buildCustomRoute } from "next/dist/server/lib/router-utils/filesystem";
import nextConfig from "../../next.config";

/**
 * An investor updates list's page (RAISE_UPDATES_ENABLED, id "ul-" and 20 letters and digits) is
 * kept out of search by header as well as by its page tag, and sends no Referer. Other launch
 * pages keep their own headers.
 */

async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = (await nextConfig.headers!()) as Header[];
  const out: Record<string, string> = {};
  for (const rule of rules) if (buildCustomRoute("header", rule, "", false).match(path) !== false) for (const h of rule.headers) out[h.key] = h.value;
  return out;
}

describe("a link only list's headers", () => {
  it.each(["/waitlist/ul-abcdefghij0123456789", "/waitlist/ul-abcdefghij0123456789/confirm"])("keeps %s out of search", async (path) => {
    const h = await headersFor(path);
    expect(h["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect(h["Referrer-Policy"]).toBe("no-referrer");
  });

  it.each(["/waitlist/camp1", "/waitlist/ul-short", "/waitlist/early-access-ul-abcdefghij0123456789"])("leaves %s as it was", async (path) => {
    expect(await headersFor(path)).not.toHaveProperty("X-Robots-Tag");
  });
});
