import type { FoundersHere } from "@/lib/auth/accessDenied";
import { isSignupLinksEnabled } from "@/lib/auth/flags";
import { inTime } from "@/lib/brandSkills/inTime";
import { anySignupBrand } from "@/lib/tenant";

/** How long a sign-in page waits to know: past it, the page is for founders too. */
const WAIT_MS = 2_000;
let made: boolean | undefined;

/**
 * Whether founders sign in here, for the sign-in pages. Taking the links out (SIGNUP_LINKS_ENABLED)
 * leaves the founders who have a brand, and the door still lets them in, so while any brand made with a
 * link is here the pages go on being theirs. With links off that is one read, kept while this process
 * runs: no brand is made with a link once they are off. When it can't be read the pages are for them too,
 * since the only harm is an account the door turns away.
 */
export async function foundersHere(): Promise<FoundersHere> {
  if (isSignupLinksEnabled()) return "links";
  try {
    made ??= await inTime(anySignupBrand(), WAIT_MS);
    return made ? "some" : "none";
  } catch {
    return "some";
  }
}
