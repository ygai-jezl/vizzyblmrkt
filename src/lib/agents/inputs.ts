import { createHash } from "node:crypto";
import { forTenant, getTenantById } from "@/lib/tenant";
import { inputsTtlAt, keepLoopDoc, loopDayId, readBrandPointers, readLoopDays, ttlMs } from "@/lib/tenant/loops";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { LoopStampSchema, type Made } from "@/lib/types/loopStamp";
import { INPUTS_COUNTS, PACK_RE, STAMP_PARTS_MAX, TURN_PACKS_MAX, type InputsCounts, type TurnTrace } from "@/lib/types/vizzyTrace";
import { isStampInputsEnabled, isVizzyTraceEnabled } from "./flags";

/**
 * The inputs (STAMP_INPUTS_ENABLED): what went into one Vizzy answer or one article draft, by id
 * only, kept in the brand's own region so a later read can say whether each input is the same,
 * changed or gone. Docs call it "what went in"; the stamp's `pack` is its hash.
 *
 * - A **ref** is `kind:id@ver`, from the closed list INPUT_KINDS, printable ASCII, at most
 *   INPUTS_CAPS.refChars characters. Anything longer, or with other characters, is kept as
 *   `kind:#<hash>` instead, so no ref ever holds words.
 * - A **part** is the sorted unique refs one tool reply read (at most INPUTS_CAPS.refs), named by
 *   partHash: the first 12 hex of sha256 over "ip1" and the refs, joined by \x1f. The four covered
 *   agent routes (business profile, brand notes, context pack, image style) keep each part as
 *   `ip:<tenant>:<part>` and add `packPart` to their reply (withInputs). Vizzy pops it before the
 *   model sees it (agents/root_agent/harness/inputs.py), so the engine only ever holds hashes.
 * - The chat route makes the envelope's own part from what the envelope carries (envelopeInputs)
 *   and sends its hash as `packEnv`. Vizzy's stamp then names the **pack**: packHash over "pack1",
 *   "e:" and the envelope part, and the sorted part tokens it read (a part hash, or `t:<tool>#<h6>`
 *   for a reply with no part), with the tokens as `parts` the first time a pack shows in a turn.
 * - The chat route checks each pack against its own envelope part and the stamp's tokens, keeps it
 *   as `in:<tenant>:<pack>` (keepTurnInputs), and counts it on Vizzy's week; a pack that doesn't
 *   add up is counted as a mismatch and never kept. The writer keeps its own list (keepInputs) and
 *   puts the pack on the draft's stamp and on its AI original.
 *
 * Never kept: words, a person's id (a person in view is `env:personId=1`, presence only) and any
 * memory's id. Every document goes LOOP_RULES.inputsDays after it was last used; a document seen
 * again moves its ttlAt on at most once a week. Nothing here ever fails the reply or the draft it
 * describes, or holds either up past INPUTS_KEEP_WAIT_MS. The hashes and the envelope's refs are mirrored in Python, and both sides test the
 * same examples (agents/root_agent/tests/data/inputs.golden.json). Server only.
 */

/** The kinds a ref may be, each with what it names. A new kind goes here, and in readInputs if it can be read again. */
export const INPUT_KINDS = {
  env: "a key the chat's envelope carried this turn, as key=value; words as a hash, a person in view as present only",
  r: "a whole reply, as a hash with its packPart left out, so a changed reply shows when no id moved",
  bp: "the business profile, by its rev",
  bf: "a kept brand fact, by id; facts are kept or removed, never changed",
  note: "a note on What we've seen, by id and when it last changed",
  lv: "an image style's learned look, by scope and version",
  ll: "an entry on the Learned list, by id",
  q: "a brand map question, by id",
  sub: "a brand map subject, by id",
  map: "the brand map, by its rev",
  hit: "a brand search hit, by its source key",
  cl: "a line with no id, as a hash of its source, link, date and words",
  know: "a knowledge source, as a hash of its address",
  proof: "a proof asset, as a hash of its words",
  fig: "one of the brand's own approved figures, by id",
  skill: "one of the brand's skills, by id and the version followed",
} as const;
export type InputKind = keyof typeof INPUT_KINDS;

/** The sizes the inputs keep to: 200 refs of 80 characters make about 16 KB at most, far under Firestore's 1 MiB a document. */
export const INPUTS_CAPS = {
  /** Refs in one part or one draft's list. */
  refs: 200,
  /** Characters in one ref. */
  refChars: 80,
  /** Part tokens on one stamp (agents/root_agent/harness/version.py has the same). */
  parts: STAMP_PARTS_MAX,
  /** Packs kept from one chat turn: the last ones its stamps named. */
  packs: TURN_PACKS_MAX,
} as const;

/** A document seen again moves its time to live on at most this often. */
export const INPUTS_REFRESH_MS = 7 * 86_400_000;

/**
 * How long a reply or a draft waits for its part or list to be kept. Past it the hash is left out
 * (the reply goes without packPart, the draft without a pack) and the write carries on by itself,
 * so a slow regional database never holds up a reply: Vizzy gives the business profile's chat view
 * 5 seconds in all, and a keep on a new instance can take up to 4 reads and writes in a row.
 */
export const INPUTS_KEEP_WAIT_MS = 1_000;

/** A pack or part hash: 12 lower case hex digits. */
export const isH12 = (v: unknown): v is string => typeof v === "string" && PACK_RE.test(v);
/** A ref as kept: a kind, a colon, then printable ASCII with no space. */
const REF_RE = /^([a-z]+):([\x21-\x7e]+)$/;
const SEP = "\x1f";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isKind = (k: string): k is InputKind => Object.prototype.hasOwnProperty.call(INPUT_KINDS, k);

/** The first 12 hex of the sha256 of some text, as UTF-8. */
export function h12(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 12);
}

/**
 * One ref: `kind:id`, or `kind:id@ver`. Null with no id. One that is too long, or holds anything
 * but printable ASCII with no space, is kept as `kind:#<hash of the whole ref>`, never cut.
 */
export function inputRef(kind: InputKind, id: string | number | null | undefined, ver?: string | number | null): string | null {
  const i = id === null || id === undefined ? "" : String(id);
  if (!i) return null;
  const v = ver === null || ver === undefined || ver === "" ? "" : `@${ver}`;
  const raw = `${kind}:${i}${v}`;
  return raw.length <= INPUTS_CAPS.refChars && REF_RE.test(raw) ? raw : `${kind}:#${h12(raw)}`;
}

/** A ref for something with no id: its parts hashed together, never kept. */
export const hashedRef = (kind: "r" | "cl" | "know" | "proof", ...parts: Array<string | null | undefined>): string => `${kind}:${h12(parts.map((p) => p ?? "").join(SEP))}`;

/** Sorted, with each once. Refs and tokens are ASCII, so this order is the same in Python. */
const sortedUnique = (xs: Iterable<string>): string[] => [...new Set(xs)].sort();

/** A part's hash, from its refs. */
export function partHash(refs: Iterable<string>): string {
  return h12(["ip1", ...sortedUnique(refs)].join(SEP));
}

/** A pack's hash, from the envelope part (or a draft's own part) and the part tokens. */
export function packHash(env: string, tokens: Iterable<string>): string {
  return h12(["pack1", `e:${env}`, ...sortedUnique(tokens)].join(SEP));
}

export interface Part {
  refs: string[];
  part: string;
  /** Refs left out past INPUTS_CAPS.refs. */
  over: number;
}

/**
 * Refs as one part: each kept once, any that isn't a ref of a known kind dropped, sorted, at most
 * INPUTS_CAPS.refs (a reply's `r:` hash always among them), and the part's hash.
 */
export function partOf(refs: Iterable<string | null | undefined>): Part {
  const valid = sortedUnique([...refs].filter((r): r is string => typeof r === "string" && r.length <= INPUTS_CAPS.refChars && REF_RE.test(r) && isKind(r.split(":")[0]!)));
  const replies = valid.filter((r) => r.startsWith("r:"));
  const kept = sortedUnique([...replies, ...valid.filter((r) => !r.startsWith("r:"))].slice(0, INPUTS_CAPS.refs));
  return { refs: kept, part: partHash(kept), over: valid.length - kept.length };
}

// ----- The envelope -----

/** Envelope keys that are never an input: who and where the brand and person are, the turn's own id, and the token. */
const ENVELOPE_SKIP = new Set(["tenantId", "userId", "region", "traceId", "ctxToken", "packEnv"]);
/** Envelope keys that name a person: kept as present only. */
const ENVELOPE_PERSON = new Set(["personId"]);
/** Envelope keys whose values are words: kept as a hash. */
const ENVELOPE_WORDS = new Set(["page"]);
const ENVELOPE_KEY_RE = /^[A-Za-z][A-Za-z0-9]{0,31}$/;
/** A value kept as it is: an id or a flag. Anything else is kept as a hash. */
const PLAIN_VALUE_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * The refs of what an envelope carries, from its payload and the mode: every key but the brand's,
 * the person's, the region, the trace id and the token, so a key added later is covered with no
 * change here. Empty values are left out. Mirrored by envelope_refs in agents/root_agent/harness/inputs.py.
 */
export function envelopeRefs(payload: Obj, mode: string | null | undefined): string[] {
  const refs: Array<string | null> = [];
  for (const [key, value] of Object.entries(payload)) {
    if (ENVELOPE_SKIP.has(key) || !ENVELOPE_KEY_RE.test(key) || typeof value !== "string" || value === "") continue;
    if (ENVELOPE_PERSON.has(key)) refs.push(inputRef("env", `${key}=1`));
    else if (ENVELOPE_WORDS.has(key) || !PLAIN_VALUE_RE.test(value)) refs.push(inputRef("env", `${key}=#${h12(value)}`));
    else refs.push(inputRef("env", `${key}=${value}`));
  }
  if (mode && PLAIN_VALUE_RE.test(mode)) refs.push(inputRef("env", `mode=${mode}`));
  return sortedUnique(refs.filter((r): r is string => r !== null));
}

const CTX = "[ctx:";

/** Where the envelope's JSON object ends in a message, just past its closing brace; -1 when the message has none. */
function envelopeEnd(text: string): number {
  if (!text.startsWith(`${CTX}{`)) return -1;
  let depth = 0;
  let inString = false;
  for (let i = CTX.length; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

/** Both switches a Vizzy turn's inputs need: the inputs, and the trace that reads the stamps. */
export const vizzyInputsOn = (): boolean => isStampInputsEnabled() && isVizzyTraceEnabled();

export interface EnvelopeInputs {
  /** The message to send: the same envelope with `packEnv` added, and the person's words after it as they were. */
  message: string;
  /** The envelope's part: its refs, and their hash as sent in packEnv. */
  env: { refs: string[]; part: string };
}

/**
 * A chat message (the `[ctx:{...}]` envelope, then the mode and the person's words) with its
 * envelope part worked out and sent as `packEnv`. Null, and the message sent as it was, while
 * STAMP_INPUTS_ENABLED or VIZZY_TRACE_ENABLED is off, or when the message has no envelope to read.
 */
export function envelopeInputs(text: string, mode: string | null | undefined): EnvelopeInputs | null {
  if (!vizzyInputsOn()) return null;
  try {
    const end = envelopeEnd(text);
    if (end < 0) return null;
    const payload: unknown = JSON.parse(text.slice(CTX.length, end));
    if (!isObj(payload)) return null;
    const { refs, part } = partOf(envelopeRefs(payload, mode));
    return { message: `${CTX}${JSON.stringify({ ...payload, packEnv: part })}${text.slice(end)}`, env: { refs, part } };
  } catch {
    return null;
  }
}

// ----- Keeping documents -----

export interface InputsDeps {
  db?: FirestoreLike;
  now?: Date;
  /** How long to wait for a keep (tests); INPUTS_KEEP_WAIT_MS otherwise. */
  waitMs?: number;
}

/** Documents this process kept or found lately, by id, with when: each is written at most once a week from here. */
const SEEN = new Map<string, number>();
const SEEN_MAX = 10_000;

/** Forget what this process kept lately (tests). */
export function forgetSeenInputs(): void {
  SEEN.clear();
}

const dayOf = (now: Date) => now.toISOString().slice(0, 10);

/** Keep one `in:` or `ip:` document if absent, its time to live moved on at most once a week. Throws when the write fails. */
async function keepDoc(ctx: TenantContext, id: string, d: Obj, deps: InputsDeps): Promise<void> {
  const now = deps.now ?? new Date();
  const last = SEEN.get(id);
  if (last !== undefined && now.getTime() - last < INPUTS_REFRESH_MS) return;
  await keepLoopDoc(ctx, id, d, { ttlAt: inputsTtlAt(now), refreshMs: INPUTS_REFRESH_MS }, deps.db);
  SEEN.delete(id);
  SEEN.set(id, now.getTime());
  if (SEEN.size > SEEN_MAX) SEEN.delete(SEEN.keys().next().value!);
}

const warn = (what: string, err: unknown) => console.warn(`[inputs] ${what} failed`, err instanceof Error ? err.message.slice(0, 200) : "error");

/**
 * Wait for a keep at most `deps.waitMs` (INPUTS_KEEP_WAIT_MS): true once it is kept, false when it
 * failed or is still going. A keep that runs late goes on by itself, and is logged if it then fails.
 * Never throws.
 */
async function keptInTime(what: string, keep: Promise<void>, deps: InputsDeps): Promise<boolean> {
  const waitMs = deps.waitMs ?? INPUTS_KEEP_WAIT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = keep.then(
    () => true,
    (err: unknown) => {
      warn(what, err);
      return false;
    },
  );
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[inputs] ${what} took over ${waitMs} ms: left out`);
      resolve(false);
    }, waitMs);
  });
  try {
    return await Promise.race([done, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** What a covered agent route answers: its status and body, and the refs its body read (only worked out while the inputs are on). */
export interface WithRefs {
  status: number;
  body: unknown;
  refs?: readonly string[];
}

/**
 * A covered agent route's answer as sent: while STAMP_INPUTS_ENABLED and VIZZY_TRACE_ENABLED are on
 * and the answer is a 200 with a body, its refs and the hash of the whole body make a part, kept
 * as `ip:` in the brand's region, and the body gains `packPart` with the part's hash. Off, or for
 * any other answer, it is sent as it was. A part that couldn't be kept, or wasn't kept within
 * INPUTS_KEEP_WAIT_MS, is left out, never the answer.
 */
export async function withInputs(ctx: TenantContext, result: WithRefs, deps: InputsDeps = {}): Promise<{ status: number; body: unknown }> {
  const answer = { status: result.status, body: result.body };
  if (result.status !== 200 || !isObj(result.body) || !vizzyInputsOn()) return answer;
  try {
    const p = partOf([...(result.refs ?? []), hashedRef("r", JSON.stringify(result.body))]);
    const keep = keepDoc(ctx, loopDayId.part(ctx.tenantId, p.part), { s: 1, refs: p.refs, ...(p.over ? { over: p.over } : {}), first: dayOf(deps.now ?? new Date()) }, deps);
    if (!(await keptInTime("keeping a part", keep, deps))) return answer;
    return { status: result.status, body: { ...result.body, packPart: p.part } };
  } catch (err) {
    warn("keeping a part", err);
    return answer;
  }
}

/** Whether a covered route should work out its refs: only while its part would be kept. */
export const inputsWanted = vizzyInputsOn;

/**
 * The writer's list (STAMP_INPUTS_ENABLED): the refs one article draft read, kept as `in:` in the
 * brand's region, and its pack, which the draft's stamp and AI original carry. The pack is packHash
 * of the refs' own part with no tokens. Null while the switch is off, or when it couldn't be kept
 * within INPUTS_KEEP_WAIT_MS.
 */
export async function keepInputs(ctx: TenantContext, refs: Iterable<string | null | undefined>, deps: InputsDeps = {}): Promise<string | null> {
  if (!isStampInputsEnabled()) return null;
  try {
    const p = partOf(refs);
    const pack = packHash(p.part, []);
    const keep = keepDoc(ctx, loopDayId.inputs(ctx.tenantId, pack), { s: 1, refs: p.refs, ...(p.over ? { over: p.over } : {}), first: dayOf(deps.now ?? new Date()) }, deps);
    return (await keptInTime("keeping a draft's inputs", keep, deps)) ? pack : null;
  } catch (err) {
    warn("keeping a draft's inputs", err);
    return null;
  }
}

/** A made thing's stamp with the pack added, when there is a stamp and the pack fits in its 512 bytes; otherwise as it was. */
export function stampWithPack(made: Made, pack: string | null | undefined): Made {
  if (!isH12(pack) || "unstamped" in made) return made;
  const withPack = LoopStampSchema.safeParse({ ...made, pack });
  return withPack.success ? ({ ...made, pack } as Made) : made;
}

const zeroCounts = (): InputsCounts => Object.fromEntries(INPUTS_COUNTS.map((k) => [k, 0])) as InputsCounts;

/**
 * Keep the packs a chat turn's stamps named (the last INPUTS_CAPS.packs), each as `in:` with the
 * envelope's refs and the stamp's part tokens, once each pack adds up again from the envelope part
 * this route sent and those tokens; one that doesn't is a mismatch, counted and never kept. A pack
 * whose stamps never carried its tokens is counted as over. The counts go on the trace, for
 * countVizzyTurn to add to the week in the same write. Nothing while `env` is null (the switches
 * off). Never throws.
 */
export async function keepTurnInputs(ctx: TenantContext, env: EnvelopeInputs["env"] | null, trace: TurnTrace, deps: InputsDeps = {}): Promise<void> {
  if (!env) return;
  const counts = zeroCounts();
  try {
    if (trace.packs.size > 0) counts.with = 1;
    else if (trace.stamp) counts.without = 1;
    counts.over += trace.packsLeftOut.size;
    const first = dayOf(deps.now ?? new Date());
    await Promise.all(
      [...trace.packs].map(async ([pack, parts]) => {
        // A pack with no tokens names none: it adds up from the envelope part alone.
        const tokens = parts ?? (packHash(env.part, []) === pack ? [] : null);
        if (!tokens) {
          counts.over += 1;
          return;
        }
        if (packHash(env.part, tokens) !== pack) {
          counts.mismatch += 1;
          return;
        }
        try {
          await keepDoc(ctx, loopDayId.inputs(ctx.tenantId, pack), { s: 1, env: env.refs, parts: sortedUnique(tokens), first }, deps);
          counts.kept += 1;
        } catch (err) {
          warn("keeping a turn's inputs", err);
          counts.failed += 1;
        }
      }),
    );
  } catch (err) {
    warn("reading a turn's inputs", err);
  }
  trace.inputs = counts;
}

// ----- Reading them back -----

export type InputStatus = "same" | "changed" | "gone" | "unknown";
export interface InputRefRead {
  ref: string;
  status: InputStatus;
}

export interface InputsRead {
  pack: string;
  /** False when there is no list by that pack, or its time to live has passed. */
  found: boolean;
  /** The day it was first kept. */
  first: string | null;
  /** What the chat's envelope carried (a Vizzy turn). */
  env: InputRefRead[];
  /** A draft's own refs (an article draft). */
  refs: InputRefRead[];
  /** Each part a tool reply read. */
  parts: Array<{ part: string; found: boolean; refs: InputRefRead[]; over: number }>;
  /** Replies with no part, as `t:<tool>#<h6>`: told apart from each other by hash, never read again. */
  tools: string[];
}

/** A stored document, or null when it is missing or its time to live has passed (Firestore deletes it within a day or so). */
const live = <T extends { ttlAt?: unknown }>(doc: T | null, now: Date): T | null => {
  if (!doc) return null;
  const at = ttlMs(doc.ttlAt);
  return at !== null && at <= now.getTime() ? null : doc;
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** A ref's kind, id and version; null for a hashed one (`kind:#...`) or one that isn't a ref. */
function parseRef(ref: string): { kind: InputKind; id: string; ver: string | null } | null {
  const m = REF_RE.exec(ref);
  if (!m || !isKind(m[1]!) || m[2]!.startsWith("#")) return null;
  const at = m[2]!.lastIndexOf("@");
  return at > 0 ? { kind: m[1] as InputKind, id: m[2]!.slice(0, at), ver: m[2]!.slice(at + 1) } : { kind: m[1] as InputKind, id: m[2]!, ver: null };
}

/**
 * Whether each ref is the same now, by reading it again by id: a brand fact, a note (changed when
 * its last change differs), a Learned list entry, an image style's look in use (changed when the
 * style uses another version), the business profile's rev, and a skill (changed when another version
 * is on, or none). Gone when it isn't there any more:
 * a removed brand fact's words go for good. Every other kind is unknown: it has no id to read again.
 */
async function statusesOf(ctx: TenantContext, refs: readonly string[], deps: InputsDeps): Promise<Map<string, InputStatus>> {
  const repo = forTenant(ctx, deps.db);
  const parsed = refs.map((ref) => ({ ref, p: parseRef(ref) }));
  const kinds = new Set(parsed.map((x) => x.p?.kind));
  const [pointers, tenant] = await Promise.all([
    kinds.has("lv") ? readBrandPointers(ctx, deps.db) : Promise.resolve(null),
    kinds.has("bp") ? getTenantById(ctx.tenantId, deps.db) : Promise.resolve(null),
  ]);
  const out = new Map<string, InputStatus>();
  await Promise.all(
    parsed.map(async ({ ref, p }) => {
      let status: InputStatus = "unknown";
      if (p?.kind === "bf") status = (await repo.businessFacts.getById(p.id)) ? "same" : "gone";
      else if (p?.kind === "ll") status = (await repo.autopilotLearned.getById(p.id)) ? "same" : "gone";
      else if (p?.kind === "note") {
        const note = await repo.brandNotes.getById(p.id);
        status = !note ? "gone" : p.ver === null || note.updatedAt === p.ver ? "same" : "changed";
      } else if (p?.kind === "fig") {
        const figure = await repo.brandFigures.getById(p.id);
        status = !figure ? "gone" : figure.status === "approved" ? "same" : "changed";
      } else if (p?.kind === "skill") {
        const skill = await repo.brandSkills.getById(p.id);
        status = !skill ? "gone" : String(skill.on?.version) === p.ver ? "same" : "changed";
      } else if (p?.kind === "lv") {
        const v = pointers?.scopes[p.id]?.v;
        status = v === undefined ? "gone" : String(v) === p.ver ? "same" : "changed";
      } else if (p?.kind === "bp") {
        const rev = tenant?.businessProfile?.rev;
        status = !tenant?.businessProfile ? "gone" : String(rev ?? 0) === p.ver ? "same" : "changed";
      }
      out.set(ref, status);
    }),
  );
  return out;
}

/**
 * The brand's own inputs by pack (`in:` and the `ip:` parts it names), each ref marked same,
 * changed, gone or unknown as of now. Read only, by ids built from the server's tenant id, so
 * another brand's inputs are never read. A document past its time to live counts as not there.
 */
export async function readInputs(ctx: TenantContext, pack: string, deps: InputsDeps = {}): Promise<InputsRead> {
  const now = deps.now ?? new Date();
  const empty: InputsRead = { pack, found: false, first: null, env: [], refs: [], parts: [], tools: [] };
  if (!isH12(pack)) return empty;
  const [list] = await readLoopDays(ctx, [loopDayId.inputs(ctx.tenantId, pack)], deps.db);
  const doc = live(list ?? null, now);
  if (!doc || !isObj(doc.d)) return empty;
  const d = doc.d;
  const tokens = strings(d.parts);
  const partIds = tokens.filter(isH12);
  const partDocs = partIds.length ? await readLoopDays(ctx, partIds.map((h) => loopDayId.part(ctx.tenantId, h)), deps.db) : [];
  const parts = partIds.map((part, i) => {
    const p = live(partDocs[i] ?? null, now);
    const pd = p && isObj(p.d) ? p.d : null;
    return { part, found: Boolean(pd), refs: strings(pd?.refs), over: typeof pd?.over === "number" ? pd.over : 0 };
  });
  const env = strings(d.env);
  const own = strings(d.refs);
  const statuses = await statusesOf(ctx, sortedUnique([...env, ...own, ...parts.flatMap((p) => p.refs)]), deps);
  const read = (refs: string[]): InputRefRead[] => refs.map((ref) => ({ ref, status: statuses.get(ref) ?? "unknown" }));
  return {
    pack,
    found: true,
    first: typeof d.first === "string" ? d.first : null,
    env: read(env),
    refs: read(own),
    parts: parts.map((p) => ({ ...p, refs: read(p.refs) })),
    tools: tokens.filter((t) => t.startsWith("t:")),
  };
}
