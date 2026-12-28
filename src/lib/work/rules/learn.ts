import { parseFirstJson } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { fence } from "@/lib/brandMap/lineChecks";
import { changeWorkRule } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { letsAgentsAct } from "./check";
import { closeWords, sameWords, workRuleId } from "./ids";
import type { ChatSaid } from "./messages";
import { RULE_LIMITS, type WorkRule } from "./types";
import { settledAt } from "./words";

/**
 * The rules learner's question and what its answer is worth (Work task 68). The question is open: no
 * list of things to look for and no examples. What keeps it honest is evidence: the model names the
 * chats and messages each rule rests on, and code checks they exist and that a new rule is in 2 chats
 * or more. The words are checked as any rule's are, and a person decides before an agent reads one.
 * The caller reads the chats and calls the model (src/lib/loops/learners/sessionRules.ts).
 */

export const LEARN_LIMITS = {
  /** Chats a new rule must be said in. One person's own habit counts: a rule is what is repeated. */
  chats: 2,
  /** New suggestions in one run. */
  fresh: 5,
  /** Rules on the brand's list shown with the question. Each is looked for in the answer all the same. */
  listed: 100,
} as const;

/** The JSON schema the model answers to. */
export const FOUND_SCHEMA = {
  type: "object",
  properties: {
    rules: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          same: { type: "integer" },
          acts: { type: "boolean" },
          said: { type: "array", items: { type: "object", properties: { chat: { type: "integer" }, message: { type: "integer" } }, required: ["chat", "message"] } },
        },
        required: ["text", "same", "acts", "said"],
      },
    },
  },
  required: ["rules"],
} as const;

/** A chat as the question shows it: whose it is, and its messages cleaned, oldest first. */
export type ShownChat = Omit<ChatSaid, "messages"> & { shown: string[] };

/** The brand's list as the question shows it: what is kept and waiting first, then the newest that were dropped or moved to the repo. */
export function listedFor(rules: readonly WorkRule[]): WorkRule[] {
  const live = rules.filter((r) => r.state === "kept" || r.state === "suggested");
  const past = rules.filter((r) => r.state === "dropped" || r.state === "in_repo").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  return [...live, ...past].slice(0, LEARN_LIMITS.listed);
}

/** The question, for these chats and this list. */
export function askFor(chats: readonly ShownChat[], listed: readonly WorkRule[]): string {
  return renderPrompt("loops.session_rules", {
    count: chats.length,
    current: listed.length ? listed.map((r, i) => `${i + 1}. ${fence("rules", r.words)}`).join("\n") : "(none yet)",
    chats: chats.map((c, i) => [`Chat ${i + 1}`, ...c.shown.map((m, n) => `${n + 1}. ${fence("chats", m)}`)].join("\n")).join("\n\n"),
    max_items: LEARN_LIMITS.fresh,
    max_chars: RULE_LIMITS.chars,
  });
}

/** One rule as the model gave it. */
export interface FoundRule {
  words: string;
  /** The number on the list it says it is, or 0. */
  same: number;
  acts: boolean;
  said: Array<{ chat: number; message: number }>;
}

/** The rules in the model's answer, or null when it can't be read. An empty list is an answer: nothing repeats. */
export function foundFrom(text: string | null): FoundRule[] | null {
  const parsed = text ? (parseFirstJson(text) as { rules?: unknown } | null) : null;
  if (!parsed || !Array.isArray(parsed.rules)) return null;
  return parsed.rules.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const r = item as { text?: unknown; same?: unknown; acts?: unknown; said?: unknown };
    const words = typeof r.text === "string" ? r.text.replace(/\s+/g, " ").trim() : "";
    const said = (Array.isArray(r.said) ? r.said : []).flatMap((s: unknown) => {
      const { chat, message } = (s ?? {}) as { chat?: unknown; message?: unknown };
      return Number.isInteger(chat) && Number.isInteger(message) ? [{ chat: chat as number, message: message as number }] : [];
    });
    // Anything but a plain no is a yes: a label too many costs a tap, and one too few hides what a rule allows.
    return words || Number(r.same) > 0 ? [{ words, same: Number.isInteger(r.same) ? (r.same as number) : 0, acts: r.acts !== false, said }] : [];
  });
}

/** What the chats bear out: a rule already on the list said in these chats, or a new one. */
export interface Grounded {
  /** Rules on the brand's list, by id, each with the chats (from 0) that say it. */
  known: Map<string, Set<number>>;
  /** New rules said in LEARN_LIMITS.chats chats or more, the most said first. */
  fresh: Array<{ words: string; acts: boolean; chats: number[] }>;
  /** New rules left out because their words can't be a rule. */
  refused: number;
}

/**
 * The answer against the chats and the brand's whole list. A message the model names counts only if
 * it is one it was shown. A rule is one already on the list when the model says so, or when its words
 * are the same as, or close to, one's words now or the words it was first offered in.
 */
export function ground(
  found: readonly FoundRule[],
  o: { tenantId: string; chats: readonly ShownChat[]; listed: readonly WorkRule[]; all: readonly WorkRule[]; refuses: (words: string) => boolean },
): Grounded {
  const out: Grounded = { known: new Map(), fresh: [], refused: 0 };
  const fresh: Array<{ words: string; acts: boolean; chats: Set<number> }> = [];
  for (const f of found) {
    const chats = new Set(f.said.flatMap(({ chat, message }) => (message >= 1 && message <= (o.chats[chat - 1]?.shown.length ?? 0) ? [chat - 1] : [])));
    if (!chats.size) continue;
    const id = f.words ? workRuleId(o.tenantId, f.words) : null;
    const same = o.listed[f.same - 1] ?? o.all.find((r) => r.id === id || sameWords(r.words) === sameWords(f.words)) ?? o.all.find((r) => closeWords(r.words, f.words));
    if (same) {
      out.known.set(same.id, new Set([...(out.known.get(same.id) ?? []), ...chats]));
      continue;
    }
    if (!f.words) continue;
    const twin = fresh.find((x) => sameWords(x.words) === sameWords(f.words) || closeWords(x.words, f.words));
    if (twin) {
      for (const c of chats) twin.chats.add(c);
      twin.acts ||= f.acts;
    } else fresh.push({ words: f.words, acts: f.acts, chats });
  }
  for (const f of fresh) {
    if (f.chats.size < LEARN_LIMITS.chats) continue;
    if (o.refuses(f.words)) out.refused += 1;
    else out.fresh.push({ words: f.words, acts: f.acts, chats: [...f.chats].sort((a, b) => a - b) });
  }
  out.fresh = out.fresh.sort((a, b) => b.chats.length - a.chats.length).slice(0, LEARN_LIMITS.fresh);
  return out;
}

/** The chats' ids, the newest chat first, as many as one rule names. */
const idsOf = (chats: readonly ShownChat[]): string[] => [...chats].reverse().flatMap((c) => c.ids).slice(0, RULE_LIMITS.sessions);

/** A kept rule's new count, over the chats that began after it got the words it has now. `reach`: every chat with a summary that was active since then was read. */
function againFor(rule: WorkRule, settled: string, said: ReadonlySet<number>, { chats, reach, now }: { chats: readonly ShownChat[]; reach: string; now: Date }): NonNullable<WorkRule["again"]> {
  const since = chats.flatMap((c, i) => (c.startedAt > settled ? [said.has(i)] : []));
  // A chat that began before and went on after may have said it since: nobody knows when, so it counts against the time it held.
  const lately = chats.flatMap((c, i) => (said.has(i) && c.lastAt > settled ? [c.lastAt] : []));
  const from = reach > settled ? reach : settled;
  // A read that didn't reach back to the count before it leaves a gap, and nobody knows what was said in one.
  const joined = rule.again && reach <= rule.again.at ? rule.again.clear : from;
  return { chats: since.filter(Boolean).length, of: since.length, whole: reach <= settled, at: now.toISOString(), clear: [...lately, joined].sort().at(-1)! };
}

/**
 * What a run found, on the brand's list, one transaction a rule, all at once:
 * - new: it joins Suggested, while fewer than the most a brand has waiting wait.
 * - waiting already: its count is this run's, when 2 chats or more say it.
 * - kept: how many of the chats that began since it got the words it has now say it again, and since
 *   when nobody has. Every kept rule is counted, so one nobody says again reads as that.
 * - dropped, or in the repo: nothing.
 *
 * A count leaves the rule's `updatedAt` alone: it is what a person's page sends back, and nothing
 * they decide on has changed. A rule someone decided on during the run keeps what they decided.
 */
export async function saveFound(
  ctx: TenantContext,
  got: Grounded,
  o: { chats: readonly ShownChat[]; all: readonly WorkRule[]; now: Date; reach: string },
  db?: FirestoreLike,
): Promise<{ suggested: number }> {
  const seenIn = (at: Iterable<number>) => {
    const chats = [...at].sort((a, b) => a - b).map((i) => o.chats[i]!);
    return { sessions: idsOf(chats), seen: { chats: chats.length, of: o.chats.length, people: new Set(chats.map((c) => c.by)).size } };
  };
  const count = async (rule: WorkRule) => {
    const said = got.known.get(rule.id) ?? new Set<number>();
    if (rule.state === "suggested" && said.size >= LEARN_LIMITS.chats) {
      const { sessions, seen } = seenIn(said);
      await changeWorkRule(ctx, rule.id, (r) => ({ result: null, ...(r?.state === "suggested" ? { rule: { ...r, seen, sessions: [...new Set([...sessions, ...r.sessions])].slice(0, RULE_LIMITS.sessions) } } : {}) }), db);
    }
    if (rule.state === "kept") {
      await changeWorkRule(
        ctx,
        rule.id,
        (r) => {
          const settled = r?.state === "kept" ? settledAt(r) : null;
          return { result: null, ...(r && settled ? { rule: { ...r, again: againFor(r, settled, said, o) } } : {}) };
        },
        db,
      );
    }
  };
  const room = RULE_LIMITS.waiting - o.all.filter((r) => r.state === "suggested").length;
  const at = o.now.toISOString();
  const add = (f: Grounded["fresh"][number]) =>
    changeWorkRule<boolean>(
      ctx,
      workRuleId(ctx.tenantId, f.words),
      (r) =>
        r
          ? { result: false }
          : {
              result: true,
              rule: {
                words: f.words,
                acts: letsAgentsAct(f.words, f.acts),
                saidActs: f.acts,
                state: "suggested",
                from: "learner",
                keyId: null,
                ...seenIn(f.chats),
                again: null,
                offeredAt: at,
                edited: null,
                kept: null,
                dropped: null,
                repo: null,
                updatedAt: at,
              },
            },
      db,
    );
  const [made] = await Promise.all([Promise.all(got.fresh.slice(0, Math.max(0, room)).map(add)), Promise.all(o.all.map(count))]);
  return { suggested: made.filter(Boolean).length };
}
