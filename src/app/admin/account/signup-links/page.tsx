import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { SignupLinks } from "@/components/admin/SignupLinks";
import { requireAdminContext } from "@/lib/auth/session";
import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { seesSignupLinks, signupBrandsGetEverything, signupLinkLists } from "@/lib/signupLinks/admin";

export const dynamic = "force-dynamic";

/**
 * Settings › Sign-up links (SIGNUP_LINKS_ENABLED): links that let a founder make a brand of their own
 * on this copy, and the brands made with them. Only the people LOOPS_OPERATOR_EMAILS names see it, with
 * a verified address; for anyone else, or with the switch off, it is not found and its tab isn't there.
 */
export default async function SignupLinksPage() {
  const ctx = await requireAdminContext();
  if (!seesSignupLinks(ctx)) notFound();
  const lists = await signupLinkLists(platformOrigin() || originFromHeaders(await headers()));
  return <SignupLinks initial={lists} everything={signupBrandsGetEverything()} />;
}
