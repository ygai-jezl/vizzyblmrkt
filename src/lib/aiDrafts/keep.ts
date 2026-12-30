import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { countDraftOutcome, countSignal, countsFor, isLoopKind } from "@/lib/loops/count";
import type { Made } from "@/lib/types/loopStamp";
import type { OriginalBy } from "@/lib/types/aiOriginal";
import { DRAFT_PAIRS_KEPT, type AngleAsk, type AiDraftDoc, type AiDraftKind, type AiDraftPair, type AiDraftVersion, type DraftPart, type DraftTrigger, type PartChange, type SourceMark } from "@/lib/types/aiDraft";
import type { JourneySkills } from "@/lib/types/brandSkill";
import { isAiDraftsKeptEnabled } from "./flags";
import { draftMeasures } from "./measure";

/**
 * Each AI draft kept beside the version the team used (AI_DRAFTS_KEPT_ENABLED, Work task 56), in
 * `ai_drafts`: kept when the AI makes it, at the code that counts it made; replaced when the AI
 * makes it again; paired with the team's version the first time the thing is final. Every write
 * comes after the save it follows and never throws, so a failed keep never stops a publish.
 */

export interface DraftDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const nowIso = (deps: DraftDeps) => (deps.now ?? (() => new Date()))().toISOString();

/** Who started the drafting: a person, the autopilot or Vizzy (as AI originals say it). */
const byOf = (ctx: Pick<TenantContext, "source">): OriginalBy => (ctx.source === "system" ? "autopilot" : ctx.source === "agent" ? "vizzy" : "person");

/**
 * A record stays well under Firestore's 1 MiB document limit: its AI version at most a quarter of
 * this, and older pairs dropped, then the newest pair's parts left out, to fit. A record that grew
 * past the limit would fail every later write, so its pairs and counts would stop for good.
 */
export const RECORD_BYTES = 800_000;
const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), "utf8");

/** The pairs to store beside this AI version: newest first, as many as fit. */
export function fitPairs(original: AiDraftVersion, pairs: AiDraftPair[]): AiDraftPair[] {
  const kept = pairs.slice(0, DRAFT_PAIRS_KEPT);
  while (kept.length > 1 && bytes({ original, pairs: kept }) > RECORD_BYTES) kept.pop();
  if (kept.length && bytes({ original, pairs: kept }) > RECORD_BYTES) {
    const p = kept[0]!;
    kept[0] = { ...p, original: { ...p.original, parts: [] }, final: { ...p.final, parts: [] }, partsLeftOut: true };
  }
  return kept;
}

const warn = (what: string, kind: string, err: unknown) => console.warn(`[ai-drafts] ${what} failed kind=${kind}:`, err instanceof Error ? err.message.slice(0, 200) : "error");

/**
 * Whether a pair counts kept or edited here. Vizzy's journeys and launch emails are counted by the
 * agent record when they go live (src/lib/agentRecord/sources.ts), so counting them here too would
 * count one draft twice.
 *
 * A record is one per thing, whoever drafts it: a journey Generate drafted and Vizzy then drafted
 * again (or the other way round) holds the newest AI version, of the newest kind, and one more
 * regeneration. The pair answers that version; the version before it stays unanswered, as any
 * version made again does.
 */
export const COUNTED_HERE: Record<AiDraftKind, boolean> = {
  journeys: true,
  "canvas.lifecycle": false,
  "canvas.journey": false,
  email_layout: true,
  ebook: true,
  architect: true,
  blog_research: true,
  autopilot_research: true,
  content_angle: true,
};

/** A draft's parts, or a way to read them only once the switch is on and the record is there. */
export type PartsOf = DraftPart[] | (() => DraftPart[]);
const read = (parts: PartsOf): DraftPart[] => (typeof parts === "function" ? parts() : parts);

export interface KeepArgs {
  id: string;
  kind: AiDraftKind;
  parts: PartsOf;
  /** The stamp the made count used, or why it has none; null where the place counts no made. */
  made: Made | null;
  journeyId?: string;
  campaignId?: string;
  workspaceId?: string;
  planId?: string;
  nodeId?: string;
  chapterId?: string;
  /** What an angle was suggested for (Work task 54). */
  angle?: AngleAsk;
  /** The brand's skills a journey's emails followed, from followedByEmail (Work task 86). */
  skills?: AiDraftVersion["skills"];
}

/** A journey's skills as its kept draft holds them: `keyOf` gives an email the start of its parts' keys. None, and the draft says nothing of skills. */
export const followedByEmail = (skills: JourneySkills | null | undefined, keyOf = (email: string) => `email:${email}`): AiDraftVersion["skills"] =>
  skills?.used.length ? skills.used.map((s) => ({ skillId: s.skillId, version: s.version, emails: s.emails.map(keyOf) })) : undefined;

const IDS = ["journeyId", "campaignId", "workspaceId", "planId", "nodeId", "chapterId"] as const;

/**
 * Keep the AI's version. Made again before the last version was paired, it replaces it and counts
 * one more regeneration; made again after, it starts afresh. Nothing with the switch off or no parts.
 */
export async function keepDraft(ctx: TenantContext, args: KeepArgs, deps: DraftDeps = {}): Promise<boolean> {
  if (!isAiDraftsKeptEnabled()) return false;
  try {
    const parts = read(args.parts);
    if (!parts.length) return false;
    const at = nowIso(deps);
    const original: AiDraftVersion = { parts, at, by: byOf(ctx), userId: ctx.userId ?? null, made: args.made, ...(args.skills ? { skills: args.skills } : {}) };
    if (bytes(original) > RECORD_BYTES / 4) {
      // The record's older version is no longer what the team sees, so it must not pair with the
      // next final: the record goes, and this draft stays unanswered.
      console.warn(`[ai-drafts] a draft too long to keep was left out kind=${args.kind}`);
      await forgetDraft(ctx, args.id, deps);
      return false;
    }
    const ids: Partial<Record<(typeof IDS)[number], string>> & Pick<AiDraftDoc, "angle"> = {};
    for (const k of IDS) if (args[k]) ids[k] = args[k];
    if (args.angle) ids.angle = args.angle;
    await forTenant(ctx, deps.db).aiDrafts.upsert(
      args.id,
      () => ({ kind: args.kind, ...ids, original, regenerations: 0, pairs: [], createdAt: at, updatedAt: at }),
      (current) => {
        const paired = current.pairs.some((p) => p.original.at === current.original.at);
        // A new version of the AI's starts with no chat edits of its own.
        return {
          kind: args.kind,
          ...ids,
          original,
          regenerations: paired ? 0 : current.regenerations + 1,
          ...(current.chatEdits ? { chatEdits: 0 } : {}),
          pairs: fitPairs(original, current.pairs),
          updatedAt: at,
        };
      },
    );
    return true;
  } catch (err) {
    warn("keeping a draft", args.kind, err);
    return false;
  }
}

export interface PairArgs {
  id: string;
  /** The team's version. Read only with the switch on and a record to pair, so a final save never pays for it otherwise. */
  parts: PartsOf;
  trigger: DraftTrigger;
  /**
   * Pair only when the team's version shares a part with the AI's: where the AI's version is handed
   * to an editor that may never apply it (an email layout), none in common means it was never used,
   * so it stays unanswered rather than reading as all removed.
   */
  needsOverlap?: boolean;
  /**
   * When the team's version was saved final (an ISO time). An AI version kept after it, such as a
   * Generate that finished while the publish was saving, isn't what the team used, so it isn't
   * paired with this final: it waits for its own.
   */
  keptBefore?: string;
  /**
   * A place's own test of what became of each part, such as research's marks for its sources. A
   * part marked "cut" is an edit even when the brief kept it.
   */
  mark?: (changes: PartChange[]) => PartChange[];
  /** Turned down, not used: the team's version is nothing, and the pair counts declined. */
  declined?: boolean;
  /** What else the record keeps from this pair on, given when it was (an angle's Create, Work task 54). */
  also?: (at: string) => Pick<AiDraftDoc, "pairedAt" | "planId">;
}

/**
 * Pair the team's version with the AI's, the first time the thing is final for that version, and
 * count it kept or edited against the AI version's stamp where COUNTED_HERE says so. Null with the
 * switch off, no record, or the AI's version already paired: a later save of the team's own work
 * is not paired again.
 */
export async function pairDraft(ctx: TenantContext, args: PairArgs, deps: DraftDeps = {}): Promise<AiDraftPair | null> {
  if (!isAiDraftsKeptEnabled()) return null;
  let kind = "unknown";
  try {
    const repo = forTenant(ctx, deps.db).aiDrafts;
    const doc = await repo.getById(args.id);
    if (!doc) return null;
    kind = doc.kind;
    if (doc.pairs.some((p) => p.original.at === doc.original.at)) return null;
    if (args.keptBefore && doc.original.at > args.keptBefore) return null;
    const parts = args.declined ? [] : read(args.parts);
    if (args.needsOverlap) {
      const theirs = new Set(parts.map((p) => p.key));
      if (!doc.original.parts.some((p) => theirs.has(p.key))) return null;
    }
    const at = nowIso(deps);
    let made: { pair: AiDraftPair; kind: AiDraftKind } | null = null;
    await repo.upsert(
      args.id,
      () => {
        throw new Error("ai draft gone");
      },
      (current: AiDraftDoc) => {
        made = null;
        if (current.pairs.some((p) => p.original.at === current.original.at)) return null;
        if (args.keptBefore && current.original.at > args.keptBefore) return null;
        const measured = draftMeasures(current.original.parts, parts, { originalAt: current.original.at, finalAt: at, regenerations: current.regenerations });
        const changes = args.mark ? args.mark(measured.changes) : measured.changes;
        let measures = current.chatEdits !== undefined ? { ...measured.measures, chatEdits: current.chatEdits } : measured.measures;
        if (args.mark) {
          const marks: Partial<Record<SourceMark, number>> = {};
          for (const c of changes) if (c.mark) marks[c.mark] = (marks[c.mark] ?? 0) + 1;
          measures = { ...measures, marks, keptAsMade: measures.keptAsMade && !marks.cut };
        }
        const pair: AiDraftPair = {
          original: current.original,
          final: { parts, at, userId: ctx.userId ?? null },
          trigger: args.trigger,
          changes,
          measures,
          ...(args.declined ? { declined: true as const } : {}),
        };
        made = { pair, kind: current.kind };
        return { pairs: fitPairs(current.original, [pair, ...current.pairs]), regenerations: 0, ...(current.chatEdits !== undefined ? { chatEdits: 0 } : {}), ...args.also?.(at), updatedAt: at };
      },
    );
    const kept = made as { pair: AiDraftPair; kind: AiDraftKind } | null;
    if (!kept) return null;
    const stamp = kept.pair.original.made;
    if (COUNTED_HERE[kept.kind] && kept.pair.declined) {
      if (stamp && !("unstamped" in stamp) && isLoopKind(stamp.kind) && countsFor(stamp.kind)) await countSignal(ctx, stamp, "declined", { db: deps.db });
    } else if (COUNTED_HERE[kept.kind]) {
      // Moved or removed parts are edits even when no word changed.
      const m = kept.pair.measures;
      await countDraftOutcome(ctx, stamp, { wordsChanged: m.keptAsMade ? 0 : Math.max(1, m.wordsChanged) }, { db: deps.db });
    }
    return kept.pair;
  } catch (err) {
    warn("pairing a draft", kind, err);
    return null;
  }
}

/**
 * One more chat edit to the AI's version not yet paired (the eBook studio's chat changed a chapter
 * it wrote). Nothing with the switch off, no record, or the version already paired. Never throws.
 */
export async function noteChatEdit(ctx: TenantContext, id: string, deps: DraftDeps = {}): Promise<boolean> {
  if (!isAiDraftsKeptEnabled()) return false;
  try {
    const repo = forTenant(ctx, deps.db).aiDrafts;
    const doc = await repo.getById(id);
    if (!doc || doc.pairs.some((p) => p.original.at === doc.original.at)) return false;
    let noted = false;
    await repo.upsert(
      id,
      () => {
        throw new Error("ai draft gone");
      },
      (current: AiDraftDoc) => {
        noted = !current.pairs.some((p) => p.original.at === current.original.at);
        return noted ? { chatEdits: (current.chatEdits ?? 0) + 1, updatedAt: nowIso(deps) } : null;
      },
    );
    return noted;
  } catch (err) {
    warn("noting a chat edit", "ebook", err);
    return false;
  }
}

/** Delete one record, as its thing is taken out (an eBook chapter removed). Whatever the switch says, so none outlives its thing. Never throws. */
export async function forgetDraft(ctx: TenantContext, id: string, deps: DraftDeps = {}): Promise<void> {
  try {
    const repo = forTenant(ctx, deps.db).aiDrafts;
    if (await repo.getById(id)) await repo.delete(id);
  } catch (err) {
    warn("forgetting a draft", "unknown", err);
  }
}

/** One record, for tests and the learners of later tasks. */
export async function readDraft(ctx: TenantContext, id: string, deps: DraftDeps = {}): Promise<AiDraftDoc | null> {
  return forTenant(ctx, deps.db).aiDrafts.getById(id).catch(() => null);
}
