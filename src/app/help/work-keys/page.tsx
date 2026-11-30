import { notFound } from "next/navigation";
import WorkKeysHelp from "@/components/help/pages/work-keys";
import { helpMetadata } from "@/lib/help/metadata";
import { isWorkKeysEnabled } from "@/lib/work/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("work-keys");

/** Served only while WORK_KEYS_ENABLED (with WORK_ENABLED) is on. */
export default function Page() {
  if (!isWorkKeysEnabled()) notFound();
  return <WorkKeysHelp />;
}
