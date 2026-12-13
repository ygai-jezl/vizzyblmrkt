import { notFound } from "next/navigation";
import BrandLookHelp from "@/components/help/pages/brand-look";
import { helpMetadata } from "@/lib/help/metadata";
import { isSitesLooksEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("brand-look");
}

/** Served only while SITES_LOOKS_ENABLED is on. */
export default function Page() {
  if (!isSitesLooksEnabled()) notFound();
  return <BrandLookHelp />;
}
