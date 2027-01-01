import { notFound } from "next/navigation";
import SignupLinksHelp from "@/components/help/pages/signup-links";
import { isSignupLinksEnabled } from "@/lib/auth/flags";
import { helpMetadata } from "@/lib/help/metadata";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("signup-links");

/** Served only while SIGNUP_LINKS_ENABLED is on (Work task 81). */
export default function Page() {
  if (!isSignupLinksEnabled()) notFound();
  return <SignupLinksHelp />;
}
