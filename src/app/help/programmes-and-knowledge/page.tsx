import ProgrammesAndKnowledgeHelp from "@/components/help/pages/programmes-and-knowledge";
import { helpMetadata } from "@/lib/help/metadata";

// Read per request: the Google Drive section follows KNOWLEDGE_GOOGLE_DRIVE_ENABLED, a runtime switch.
export const dynamic = "force-dynamic";
export const metadata = helpMetadata("programmes-and-knowledge");

export default function Page() {
  return <ProgrammesAndKnowledgeHelp />;
}
