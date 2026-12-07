import { notFound } from "next/navigation";
import WeeklyRetroHelp from "@/components/help/pages/weekly-retro";
import { helpMetadata } from "@/lib/help/metadata";
import { isLoopsRetroOn } from "@/lib/loops/flags";

export const dynamic = "force-dynamic";
export const metadata = helpMetadata("weekly-retro");

/** Served only while LOOPS_RETRO_ENABLED is on (learning loops step 6). */
export default function Page() {
  if (!isLoopsRetroOn()) notFound();
  return <WeeklyRetroHelp />;
}
