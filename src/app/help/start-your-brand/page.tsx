import { notFound } from "next/navigation";
import StartYourBrandHelp from "@/components/help/pages/start-your-brand";
import { isSignupLinksEnabled } from "@/lib/auth/flags";
import { helpMetadata } from "@/lib/help/metadata";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("start-your-brand");

/** Served only while SIGNUP_LINKS_ENABLED is on (Work task 81). */
export default function Page() {
  if (!isSignupLinksEnabled()) notFound();
  return <StartYourBrandHelp />;
}
