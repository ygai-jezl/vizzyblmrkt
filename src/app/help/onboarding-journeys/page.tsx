import OnboardingJourneysHelp from "@/components/help/pages/onboarding-journeys";
import { helpMetadata } from "@/lib/help/metadata";

export const metadata = helpMetadata("onboarding-journeys");

/** A page of its own, so Next.js never passes the route's props to the help body. */
export default function Page() {
  return <OnboardingJourneysHelp />;
}
