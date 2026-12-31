import { mutateSenderConfig } from "@/lib/admin/senderConfig";
import { isDomainRecordChecksEnabled } from "@/lib/email/flags";
import {
  addSendingDomain,
  applyRecordValidity,
  checkPublishedRecords,
  checkSendingDomain,
  mandrillConfigured,
  senderDnsRecords,
  type ProviderDomainStatus,
  type PublishedRecords,
} from "@/lib/email/senderDomains";
import { logDomainGrant } from "@/lib/tenant";
import type { SenderDomain, Tenant } from "@/lib/types/tenant";
import { sendingProof, sendingSettled, withOwnRecord, type SendingProof } from "./ownership";

/**
 * A look at one of a brand's sending domains: ask the email provider about it, and save what it says.
 * Settings › Sending looks while its page is open (domains/verify), and the scheduled email run takes the
 * second looks that are due (`takeSecondLooks`).
 */

/** How long after the provider first stops calling a verified domain verified the same answer counts. */
const SECOND_LOOK_MS = 5 * 60_000;
/** After this long a first answer is too old to be half of two: the next one is a first again. */
const DOUBT_LASTS_MS = 60 * 60_000;
/** Second looks one run takes; any more wait for the next. */
const LOOKS_PER_RUN = 10;

interface Question {
  tenantId: string;
  /** The brand's domain as it was just read. */
  entry: SenderDomain;
  /**
   * Ask for the ownership key too when the domain has none yet, as one added before there was a
   * provider hasn't: one more call, so only for a press of the button.
   */
  newKey?: boolean;
  actorUid?: string;
}

interface Answer {
  checked: ProviderDomainStatus;
  /** What our own look in DNS found; absent with record checks off. */
  published?: PublishedRecords;
  verifyTxtKey?: string;
  /** What the provider's word is worth to this brand. */
  proof: SendingProof;
}

export interface DomainLook {
  /** False when the provider couldn't be asked; `reason` says why. */
  ok: boolean;
  reason?: string;
  /** The brand's domains as saved. */
  domains: SenderDomain[];
}

async function ask({ tenantId, entry, newKey }: Question): Promise<Answer> {
  const { domain } = entry;
  const key = entry.verifyTxtKey ?? (newKey ? (await addSendingDomain(domain)).verifyTxtKey : undefined);
  const [checked, published] = await Promise.all([
    checkSendingDomain(domain),
    isDomainRecordChecksEnabled() ? checkPublishedRecords(domain) : Promise.resolve(undefined),
  ]);
  // After the provider's answer, never beside it (see sendingProof).
  const proof = await sendingProof({ tenantId, domain, entry, says: checked.status });
  return { checked, published, verifyTxtKey: key ?? checked.verifyTxtKey, proof };
}

/**
 * Save what the provider said. With EMAIL_DOMAIN_RECORD_CHECKS_ENABLED each row gets a real tick from our
 * own look for SPF and DMARC in DNS; the domain's status stays the provider's verdict.
 *
 * The provider's account is shared by every brand, so its first "verified" counts for this brand only
 * when nobody else here could have earned it, or once the brand's own record is found (sendingProof in
 * ./ownership.ts). From then on the provider's word is enough. It is still the provider's word: while it
 * says pending, so does the domain, but for a verified one the first time. The provider looks the
 * records up as it answers, and one lookup can go wrong, so the domain stays verified, with a note of
 * when (`doubtedAt`), until the provider says the same again SECOND_LOOK_MS later.
 */
async function save({ tenantId, entry, actorUid }: Question, { checked, published, verifyTxtKey, proof }: Answer): Promise<DomainLook> {
  const { domain } = entry;
  const now = new Date().toISOString();
  // About to count for the first time: on the log before it does, so no grant goes unrecorded.
  if (checked.status === "verified" && proof.counts && !sendingSettled(entry)) {
    await logDomainGrant({ tenantId, host: domain, action: "grant", use: "sending", method: proof.ownRecord ? "dns_txt" : "mandrill_dns", actorUid, createdAt: now });
  }

  // Atomic per-domain write: re-find the domain in the FRESH config so a concurrent writer (the
  // web-routing DNS challenge saving its token, or another look) isn't undone by a stale overwrite.
  const next = await mutateSenderConfig(tenantId, (cur) => {
    const fresh = cur.domains.find((d) => d.domain === domain);
    // Removed meanwhile, or removed and added again: this look was at the one before.
    if (!fresh || fresh.addedAt !== entry.addedAt) return cur;
    const settled = sendingSettled(fresh);
    const ownRecord = fresh.ownRecord === "found" ? fresh.ownRecord : (proof.ownRecord ?? fresh.ownRecord);
    const token = fresh.dnsTxtToken ?? proof.token;
    // Since when the provider no longer calls a verified domain verified, and whether that is too new to count.
    const doubtedAt = fresh.status === "verified" && checked.status !== "verified" ? firstOfTwo(fresh.doubtedAt, now) : undefined;
    const tooNew = doubtedAt !== undefined && sinceMs(doubtedAt, now) < SECOND_LOOK_MS;
    // What the provider last said. One that couldn't be asked changes nothing but the note, so a
    // timeout never stops a verified domain from sending.
    const said = checked.ok
      ? {
          status: tooNew ? fresh.status : checked.status === "verified" && !settled && !proof.counts ? ("pending" as const) : checked.status,
          dkimValid: checked.dkimValid,
          spfValid: checked.spfValid,
          lastCheckedAt: now,
          doubtedAt: tooNew ? doubtedAt : undefined,
        }
      : {};
    // Regenerate from scratch so legacy single-TXT DKIM rows heal to the CNAME set.
    const records = checked.ok ? applyRecordValidity(senderDnsRecords(domain, verifyTxtKey), checked, published) : fresh.records;
    const updated: SenderDomain = {
      ...fresh,
      ...said,
      records: withOwnRecord(records, domain, { ownRecord, token }),
      ...(ownRecord ? { ownRecord, dnsTxtToken: token } : {}),
      ...(verifyTxtKey ? { verifyTxtKey } : {}),
      ...(checked.detail ? { detail: checked.detail } : { detail: undefined }),
    };
    if (updated.status === "verified" || settled) updated.verifiedAt = fresh.verifiedAt ?? now;
    return { ...cur, domains: cur.domains.map((d) => (d.domain === domain ? updated : d)) };
  });
  return { ok: checked.ok, reason: checked.detail, domains: next.domains };
}

/** Ask the provider about one of a brand's domains, and save the answer. */
export async function lookAtDomain(question: Question): Promise<DomainLook> {
  return save(question, await ask(question));
}

const sinceMs = (at: string, now: string) => Date.parse(now) - Date.parse(at);

/** When the first of the two answers came: the one on the note, or this one when that is too old. */
function firstOfTwo(noted: string | undefined, now: string): string {
  return noted && sinceMs(noted, now) < DOUBT_LASTS_MS ? noted : now;
}

/**
 * Take every second look that is due. The page looks too, but only while somebody has it open, and
 * until the second look a domain whose records are really gone goes on being sent from, and refused.
 * The scheduled email run calls this before it sends, with the brands it has just read. Never throws:
 * a look that couldn't be made is due again in the next run.
 */
export async function takeSecondLooks(tenants: readonly Pick<Tenant, "id" | "emailSenderConfig">[], nowMs: number): Promise<void> {
  if (!mandrillConfigured()) return;
  const now = new Date(nowMs).toISOString();
  const due: Question[] = tenants
    .flatMap((t) => (t.emailSenderConfig?.domains ?? []).map((entry) => ({ tenantId: t.id, entry })))
    .filter(({ entry }) => entry.status === "verified" && entry.doubtedAt !== undefined && sinceMs(entry.doubtedAt, now) >= SECOND_LOOK_MS)
    .slice(0, LOOKS_PER_RUN);
  // Asked all at once, so a provider that doesn't answer costs the run seconds. Saved one after another:
  // a brand's domains are all on its one record.
  const answers = await Promise.allSettled(due.map((q) => ask(q)));
  for (const [i, answer] of answers.entries()) {
    try {
      if (answer.status === "rejected") throw answer.reason;
      await save(due[i]!, answer.value);
    } catch (err) {
      console.warn(`[domains] tenant ${due[i]!.tenantId} second look failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    }
  }
}
