import type { Metadata } from "next";
import { HereAlreadyView, LinkClosedView, LinkUnreadView, StartBrand } from "@/components/auth/StartBrand";
import { isIdeaStartEnabled, isPasswordSigninAvailable } from "@/lib/auth/flags";
import { getAdminContext } from "@/lib/auth/session";
import { legalHrefs } from "@/lib/legal/hrefs";
import { START_WORDS } from "@/lib/signupLinks/words";
import { brandRegions, getTenantById, openSignupLink } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// The address is what lets somebody in: never index the page, and send on only which site it is on
// (next.config.ts says why not nothing).
export const metadata: Metadata = { title: START_WORDS.title, robots: { index: false, follow: false }, referrer: "strict-origin" };

/**
 * A sign-up link's page (Work task 81, SIGNUP_LINKS_ENABLED): /start/<token>. Somebody new makes their
 * account and names their brand. Every link that can't be used reads the same, whatever is wrong with
 * it, and with the switch off that is all of them. Opening it uses nothing: a place goes with a brand.
 */
export default async function StartPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const here = await getAdminContext();
  if (here) {
    const brand = await getTenantById(here.tenantId).catch(() => null);
    return <HereAlreadyView name={brand?.tenantName ?? null} />;
  }
  let regions: Awaited<ReturnType<typeof brandRegions>>;
  try {
    if (!(await openSignupLink(token))) return <LinkClosedView />;
    regions = await brandRegions();
  } catch (err) {
    console.error("[start] the link couldn't be checked", { code: String((err as { code?: unknown } | null)?.code ?? "unknown") });
    return <LinkUnreadView href={`/start/${encodeURIComponent(token)}`} />;
  }
  return <StartBrand token={token} passwordSignin={isPasswordSigninAvailable()} legal={legalHrefs()} regions={regions} asksMaking={isIdeaStartEnabled()} />;
}
