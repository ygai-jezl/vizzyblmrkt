import { notFound } from "next/navigation";
import SeeWhatMovedHelp from "@/components/help/pages/see-what-moved";
import { helpMetadata } from "@/lib/help/metadata";
import { isBrandResultEnabled } from "@/lib/results/flags";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  return helpMetadata("see-what-moved");
}

/** Served only while a brand can pick its one number (BRAND_RESULT_ENABLED). */
export default function Page() {
  if (!isBrandResultEnabled()) notFound();
  return <SeeWhatMovedHelp />;
}
