import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { consentCheckMode, type ConsentCheckMode } from "@/lib/consent/flags";
import type { ConsentWhy } from "@/lib/ontology/consent";
import { decideWith, readConsentInputs, type ConsentInputs, type MayEmail, type MayEmailAsk } from "./consentCheck";
import { regrantFromSignup } from "@/lib/consent/record";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";

/**
 * How each send asks the consent record, as the switches say (piece F2):
 * - off: the send's own check, exactly as today; the record isn't read.
 * - shadow (CONSENT_CHECK_SHADOW_ENABLED): the send's own check decides, and the record is asked
 *   beside it. Only disagreements are logged, as counts by brand, path and why, under one stable
 *   prefix, never an address, a person id or a token. A failed read never touches the send.
 * - check (CONSENT_CHECK_ENABLED): the record decides, and the caller records each skip with why.
 * Both need CONSENT_RECORD_ENABLED; without it they behave as off.
 */

/** The sends that ask the record, as the shadow log names them. */
export type SendPath =
  | "legacy_journey"
  | "waitlist_journey"
  | "product_journey"
  | "product_journey_marketing"
  | "invite"
  | "investor_update"
  | "hosted_confirm"
  | "site_confirm"
  | "offboarding"
  | "mailchimp_sync";

/** Every shadow line starts with this, so Cloud Logging finds them: textPayload:"[consent-shadow]". */
export const SHADOW_PREFIX = "[consent-shadow]";

interface ShadowRow {
  /** The brand, by its id (the owner asked for it): never an address, a person id or a token. */
  tenant: string;
  path: SendPath;
  /** check_skips: today sends and the record wouldn't; check_sends: the other way round. */
  way: "check_skips" | "check_sends";
  /** The record's reason when it would skip; "none" when it would send. */
  why: ConsentWhy | "none";
  n: number;
}

/** A run's disagreements, counted, then logged once per brand, path, way and why. Holds no address or person id. */
export class ShadowTally {
  private readonly rows = new Map<string, ShadowRow>();

  note(tenant: string, path: SendPath, todayOk: boolean, record: Pick<MayEmail, "ok" | "why">): void {
    if (todayOk === record.ok) return;
    const way = record.ok ? "check_sends" : "check_skips";
    const why = record.ok ? "none" : (record.why ?? "never_agreed");
    const key = `${tenant}|${path}|${way}|${why}`;
    const row = this.rows.get(key) ?? { tenant, path, way, why, n: 0 };
    row.n += 1;
    this.rows.set(key, row);
  }

  /** What was counted so far (tests read it). */
  counts(): ShadowRow[] {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }

  /** One line per brand, path, way and why, then empty. Never throws: a run's other work can't lose it, nor it theirs. */
  flush(): void {
    try {
      for (const row of this.rows.values()) console.info(`${SHADOW_PREFIX} ${JSON.stringify(row)}`);
    } catch {
      // Logging failed: nothing to do but move on.
    }
    this.rows.clear();
  }
}

export interface GateAnswer {
  ok: boolean;
  /** Who decided: the send's own check (off, shadow), or the record (check). */
  by: "today" | "record";
  /** The record's reason, when it decided no. */
  why: ConsentWhy | null;
  proof: string | null;
  /** What the record said, read once, for a second question in the same run (shadow and check). */
  inputs: ConsentInputs | null;
}

export interface GateDeps {
  db?: FirestoreLike;
  /** A run's tally; without one, a disagreement is logged at once as a count of one. */
  tally?: ShadowTally;
  /** The record as read earlier in this run, so it isn't read twice. */
  inputs?: ConsentInputs | null;
  /** The mode, when the caller read it already. */
  mode?: ConsentCheckMode;
  /**
   * The check keeps today's answer as well (offboarding keeps its unsubscribe check): a no from today
   * is a no with this reason, in check and in what shadow counts.
   */
  keepToday?: ConsentWhy;
}

/** For a step that sends nothing (a condition, an exit, a rehearsal to the operator): shadow neither reads nor counts it. */
export function noShadow(): { mode?: ConsentCheckMode } {
  return consentCheckMode() === "shadow" ? { mode: "off" } : {};
}

async function recordAnswer(ctx: TenantContext, ask: MayEmailAsk, deps: GateDeps): Promise<{ answer: MayEmail; inputs: ConsentInputs | null }> {
  const inputs =
    deps.inputs !== undefined
      ? deps.inputs
      : (await readConsentInputs(ctx, [{ email: ask.email, topic: ask.topic }], { db: deps.db }))[0] ?? null;
  return { answer: inputs ? decideWith(inputs, ask) : { ok: false, why: "never_agreed", proof: null }, inputs };
}

/**
 * Ask one send's question as the switches say. `today` is the send's own check (true: it may go);
 * it isn't run while the check is on.
 */
export async function consentGate(
  ctx: TenantContext,
  path: SendPath,
  ask: MayEmailAsk,
  today: () => boolean | Promise<boolean>,
  deps: GateDeps = {},
): Promise<GateAnswer> {
  const mode = deps.mode ?? consentCheckMode();
  if (mode === "check") {
    const { answer, inputs } = await recordAnswer(ctx, ask, deps);
    if (answer.ok && deps.keepToday && !(await today())) return { ok: false, by: "record", why: deps.keepToday, proof: null, inputs };
    return { ok: answer.ok, by: "record", why: answer.why, proof: answer.proof, inputs };
  }
  const ok = await today();
  if (mode === "off") return { ok, by: "today", why: null, proof: null, inputs: null };
  try {
    const { answer, inputs } = await recordAnswer(ctx, ask, deps);
    const checked = answer.ok && deps.keepToday && !ok ? { ok: false, why: deps.keepToday } : answer;
    if (deps.tally) deps.tally.note(ctx.tenantId, path, ok, checked);
    else {
      const once = new ShadowTally();
      once.note(ctx.tenantId, path, ok, checked);
      once.flush();
    }
    return { ok, by: "today", why: null, proof: null, inputs };
  } catch (err) {
    // The shadow never touches a send: a failed read is a warning, with no address or id (an
    // error's message can name a document, so only its kind is kept).
    console.warn(`[consent] shadow read failed path=${path} error=${err instanceof Error ? err.name : "unknown"}`);
    return { ok, by: "today", why: null, proof: null, inputs: null };
  }
}

/**
 * How long a confirmed sign-up's step waits for its agreement to be on the record: 7 days from the
 * first hold (kept on the job or the enrolment). After that the step ends as any skip does, with the
 * record's reason.
 */
export const CONSENT_HOLD_MAX_MS = 7 * 86_400_000;

/** What signupGate answers: the gate's answer, whether to hold, and the first hold's time to keep. */
export type SignupGateAnswer = GateAnswer & {
  hold: boolean;
  /** When the step was first held for this (kept by the caller while it holds); null when it never was. */
  heldSince: string | null;
};

/**
 * A sign-up's marketing email for its idea, asked as consentGate asks it. With the check on, a
 * confirmed sign-up whose idea the record says nothing about (never agreed, or not confirmed while
 * the person record lags) is never ended for a lost write at once: the agreement is written again
 * from the sign-up and the record asked again, and if it still says nothing the send holds (`hold`)
 * to try later. The first hold's time (`heldSince`, which the caller keeps and passes back) is set
 * once; CONSENT_HOLD_MAX_MS after it the send stops holding and is a no with the record's reason.
 */
export async function signupGate(
  ctx: TenantContext,
  path: SendPath,
  signup: Pick<Signup, "id" | "campaignId" | "email" | "phone" | "status" | "joinedVia" | "createdAt">,
  campaign: () => Promise<Pick<Campaign, "id" | "usesSignupVerification" | "linkOnly"> | null>,
  today: () => boolean | Promise<boolean>,
  deps: GateDeps & { heldSince?: string | null; nowMs?: number } = {},
): Promise<SignupGateAnswer> {
  const ask: MayEmailAsk = { email: signup.email, purpose: "marketing_email", scope: `idea:${signup.campaignId}` };
  const first = await consentGate(ctx, path, ask, today, deps);
  const missing = (a: GateAnswer) => a.by === "record" && !a.ok && (a.why === "never_agreed" || a.why === "not_confirmed");
  if (!missing(first) || signup.status !== "verified_active") return { ...first, hold: false, heldSince: null };
  await regrantFromSignup(ctx, signup, await campaign().catch(() => null), { db: deps.db });
  const again = await consentGate(ctx, path, ask, today, { ...deps, inputs: undefined, mode: "check" });
  if (!missing(again)) return { ...again, hold: false, heldSince: null };
  const nowMs = deps.nowMs ?? Date.now();
  // The first hold's time, never moved by a later hold; one that can't be read starts now.
  const kept = deps.heldSince ? Date.parse(deps.heldSince) : NaN;
  const sinceMs = Number.isFinite(kept) && kept <= nowMs ? kept : nowMs;
  const heldSince = new Date(sinceMs).toISOString();
  return { ...again, hold: nowMs - sinceMs < CONSENT_HOLD_MAX_MS, heldSince };
}
