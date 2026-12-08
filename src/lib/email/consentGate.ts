import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { consentCheckMode, type ConsentCheckMode } from "@/lib/consent/flags";
import type { ConsentWhy } from "@/lib/ontology/consent";
import { decideWith, readConsentInputs, type ConsentInputs, type MayEmail, type MayEmailAsk } from "./consentCheck";

/**
 * How each send asks the consent record, as the switches say (piece F2):
 * - off: the send's own check, exactly as today; the record isn't read.
 * - shadow (CONSENT_CHECK_SHADOW_ENABLED): the send's own check decides, and the record is asked
 *   beside it. Only disagreements are logged, as counts by path and why, under one stable prefix,
 *   never an address or an id. A failed read never touches the send.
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
  path: SendPath;
  /** check_skips: today sends and the record wouldn't; check_sends: the other way round. */
  way: "check_skips" | "check_sends";
  /** The record's reason when it would skip; "none" when it would send. */
  why: ConsentWhy | "none";
  n: number;
}

/** A run's disagreements, counted, then logged once per path, way and why. Holds no address or id. */
export class ShadowTally {
  private readonly rows = new Map<string, ShadowRow>();

  note(path: SendPath, todayOk: boolean, record: Pick<MayEmail, "ok" | "why">): void {
    if (todayOk === record.ok) return;
    const way = record.ok ? "check_sends" : "check_skips";
    const why = record.ok ? "none" : (record.why ?? "never_agreed");
    const key = `${path}|${way}|${why}`;
    const row = this.rows.get(key) ?? { path, way, why, n: 0 };
    row.n += 1;
    this.rows.set(key, row);
  }

  /** What was counted so far (tests read it). */
  counts(): ShadowRow[] {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }

  /** One line per path, way and why, then empty. */
  flush(): void {
    for (const row of this.rows.values()) console.info(`${SHADOW_PREFIX} ${JSON.stringify(row)}`);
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
}

async function recordAnswer(ctx: TenantContext, ask: MayEmailAsk, deps: GateDeps): Promise<{ answer: MayEmail; inputs: ConsentInputs | null }> {
  const inputs =
    deps.inputs !== undefined
      ? deps.inputs
      : (await readConsentInputs(ctx, [{ email: ask.email, topic: ask.topic, record: ask.purpose !== "transactional" }], { db: deps.db }))[0] ?? null;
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
    return { ok: answer.ok, by: "record", why: answer.why, proof: answer.proof, inputs };
  }
  const ok = await today();
  if (mode === "off") return { ok, by: "today", why: null, proof: null, inputs: null };
  try {
    const { answer, inputs } = await recordAnswer(ctx, ask, deps);
    if (deps.tally) deps.tally.note(path, ok, answer);
    else {
      const once = new ShadowTally();
      once.note(path, ok, answer);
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
