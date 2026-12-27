import { queryToken } from "@/lib/crm/searchTokens";
import type { forTenant } from "@/lib/tenant";
import type { Contact } from "@/lib/types/contact";
import { linkedinPages, linkedinProfile, lostItsCapitals, type LinkedInProfile } from "./linkedin";

/** Records read for one word: only those who hold the page count. */
const WORD_READ = 10;

/**
 * Who in People holds a LinkedIn page, however it was written there and here. LinkedIn's own member
 * id is kept with its capitals, and one that comes without them can't say what they were, so it is
 * looked for by the words a record is searched by, which are all in lower case. A product or a later
 * sign-up that writes someone's words again leaves this one out, and only their page finds them then.
 */
export async function linkedinHolders(contacts: Pick<ReturnType<typeof forTenant>["contacts"], "find">, profile: LinkedInProfile, limit: number): Promise<Contact[]> {
  const byPage = await contacts.find({ where: [["linkedin", "in", linkedinPages(profile)]], limit });
  if (!lostItsCapitals(profile)) return byPage;
  const byWord = await contacts.find({ where: [["searchTokens", "array-contains", queryToken(profile.handle)]], limit: WORD_READ });
  const holds = byWord.filter((p) => linkedinProfile(p.linkedin)?.handle === profile.handle && !byPage.some((x) => x.id === p.id));
  return [...byPage, ...holds].slice(0, limit);
}
