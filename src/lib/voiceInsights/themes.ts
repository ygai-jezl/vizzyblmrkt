import { createHash } from "node:crypto";
import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { quoteKey } from "@/lib/agents/grounding";
import { TEXT_MODEL } from "@/lib/agents/modelConfig";
import { getPrompt, renderPrompt } from "@/lib/agents/prompts/registry";
import { holdsScrubbedMark, identityScrubber } from "@/lib/audience/identityScrubber";
import { aiTellsIn } from "@/lib/content/writingRules";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Signup } from "@/lib/types/signup";
import { THEME_SIGNUPS_MAX, voiceThemesDocId, type VoiceTheme, type VoiceThemesDoc } from "@/lib/types/voiceThemes";
import { fenced, tidy } from "./read";
import { THEMES_EVERY } from "./themeRecords";

/**
 * What people said across a launch (VOICE_INSIGHTS_THEMES_ENABLED, ADR-0032, decision 22): themes
 * rebuilt from the launch's chat summaries, never from what people said. Each summary done counts
 * toward the launch's next build; at THEMES.EVERY the launch is due, and the tick's lane rebuilds
 * it with one JSON call on voice_chat.themes, in the brand's region, metered as voice_insights.
 *
 * It fails closed. A theme survives only when it rests on at least THEMES.MIN_PEOPLE of the
 * summaries sent, by their ids; its label is in house style, at most THEMES.LABEL_MAX characters,
 * with no AI tell, no scrubber mark and none of the people's names or addresses. A person counts
 * once a theme. Labels never quote anyone.
 */

export const THEMES_PROMPT = "voice_chat.themes";

export const THEMES = {
  /** A launch is rebuilt after this many new summaries. */
  EVERY: THEMES_EVERY,
  /** The most summaries one build reads (any more: a sample of this many). */
  SUMMARIES_MAX: THEME_SIGNUPS_MAX,
  THEMES_MAX: 8,
  LABEL_MAX: 60,
  /** A theme rests on at least this many people's summaries. */
  MIN_PEOPLE: 2,
  /** Builds that fail in a row before the launch waits for THEMES.EVERY more summaries. */
  TRIES: 3,
  /** Launches one brand gets rebuilt a run. */
  PER_RUN: 2,
  /** Times a build checks who is still here when erases keep landing before its write; then it waits for the next run. */
  WRITE_TRIES: 3,
  TIMEOUT_MS: 30_000,
} as const;

/** One summary a build reads, with whose it is. */
export interface SummaryRow {
  signupId: string;
  summary: string;
  at: string;
  person: { name: string | null; email: string | null };
}

const Raw = z.object({ themes: z.array(z.unknown()).max(40).catch([]) }).catch({ themes: [] });
const RawTheme = z.object({ label: z.string().max(300), ids: z.array(z.string().max(20)).max(2000) });

/** The response's shape, held to by the API (responseJsonSchema); counts are checked in code. */
export const THEMES_SCHEMA = {
  type: "object",
  properties: {
    themes: {
      type: "array",
      items: { type: "object", properties: { label: { type: "string" }, ids: { type: "array", items: { type: "string" } } }, required: ["label", "ids"] },
    },
  },
  required: ["themes"],
} as const;

/** A theme's id: stable for the same label. */
export const themeIdOf = (label: string) => `th_${createHash("sha256").update(quoteKey(label)).digest("hex").slice(0, 12)}`;

/** The summaries for the prompt, one a line, each by a short id (s1, s2...) that maps back to its sign-up. */
export function summariesForPrompt(rows: readonly SummaryRow[]): string {
  return rows.map((r, i) => `[s${i + 1}] ${fenced(r.summary)}`).join("\n");
}

/**
 * The model's themes, checked against the summaries sent. Pure, and fails closed: a label that is
 * too long, holds an AI tell, a scrubber mark or anyone's name or address is dropped with its theme,
 * and so is a theme resting on fewer than THEMES.MIN_PEOPLE summaries. Most people first.
 */
export function checkThemes(raw: unknown, rows: readonly SummaryRow[]): VoiceTheme[] {
  const scrubbers = rows.map((r) => identityScrubber({ name: r.person.name, email: r.person.email }));
  const byShortId = new Map<string, SummaryRow>(rows.map((r, i) => [`s${i + 1}`, r]));
  const order = new Map(rows.map((r, i) => [r.signupId, i] as const));
  const out = new Map<string, VoiceTheme>();
  for (const item of Raw.parse(raw ?? null).themes) {
    const t = RawTheme.safeParse(item);
    if (!t.success) continue;
    const label = tidy(t.data.label);
    if (label.length < 3 || label.length > THEMES.LABEL_MAX) continue;
    if (aiTellsIn(label).length || holdsScrubbedMark(label)) continue;
    // A label that names one of the people (or their address) is dropped, never rewritten.
    if (scrubbers.some((scrub) => scrub(label) !== label)) continue;
    const ids = [...new Set(t.data.ids.map((id) => id.trim().replace(/^\[|\]$/g, "").toLowerCase()))]
      .map((id) => byShortId.get(id)?.signupId)
      .filter((id): id is string => !!id);
    const id = themeIdOf(label);
    const merged = [...new Set([...(out.get(id)?.signupIds ?? []), ...ids])];
    if (!merged.length) continue;
    out.set(id, { id, label: out.get(id)?.label ?? label, count: merged.length, signupIds: merged });
  }
  return (
    [...out.values()]
      .filter((t) => t.count >= THEMES.MIN_PEOPLE)
      // Newest summary first within a theme, so its first names are its latest.
      .map((t) => {
        const signupIds = [...t.signupIds].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).slice(0, THEME_SIGNUPS_MAX);
        return { ...t, signupIds, count: signupIds.length };
      })
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, THEMES.THEMES_MAX)
  );
}

/** A launch's done summaries, newest first, up to THEMES.SUMMARIES_MAX (by equality, so no composite index). */
export async function summaryRows(ctx: TenantContext, campaignId: string, db?: FirestoreLike): Promise<SummaryRow[]> {
  const rows = (await forTenant(ctx, db).signups.find({
    where: [
      ["campaignId", "==", campaignId],
      ["aiConversation.insight.state", "==", "done"],
    ],
    limit: THEMES.SUMMARIES_MAX,
    select: ["tenantId", "campaignId", "firstName", "lastName", "email", "aiConversation.insight"],
  })) as Array<Pick<Signup, "id" | "firstName" | "lastName" | "email" | "aiConversation">>;
  return rows
    .flatMap((s) => {
      const i = s.aiConversation?.insight;
      if (i?.state !== "done" || !i.summary.trim()) return [];
      return [{ signupId: s.id, summary: i.summary, at: i.at, person: { name: [s.firstName, s.lastName].filter(Boolean).join(" ") || null, email: s.email ?? null } }];
    })
    .sort((a, b) => b.at.localeCompare(a.at) || a.signupId.localeCompare(b.signupId));
}

export interface BuildDeps {
  db?: FirestoreLike;
  generate?: typeof generateJsonWithSchema;
  nowMs?: number;
}

export type BuildResult = { ok: true; themes: number; chatsRead: number } | { ok: false; reason: "not_due" | "too_few" | "no_answer" | "busy" };

/** Sign-ups read by id at once when a build checks who is still here. */
const HERE_BATCH = 50;

/**
 * The themes with only the sign-ups still on the launch: one erased since the build read the
 * summaries is taken out, and a theme left resting on fewer than THEMES.MIN_PEOPLE goes.
 */
export async function withoutErased(ctx: TenantContext, campaignId: string, themes: readonly VoiceTheme[], db?: FirestoreLike): Promise<VoiceTheme[]> {
  const repo = forTenant(ctx, db);
  const ids = [...new Set(themes.flatMap((t) => t.signupIds))];
  const here = new Set<string>();
  for (let i = 0; i < ids.length; i += HERE_BATCH) {
    const batch = ids.slice(i, i + HERE_BATCH);
    const got = await Promise.all(batch.map((sid) => repo.signups.getById(sid)));
    got.forEach((s, j) => {
      if (s && s.campaignId === campaignId) here.add(batch[j]!);
    });
  }
  return themes
    .map((t) => {
      const signupIds = t.signupIds.filter((sid) => here.has(sid));
      return { ...t, signupIds, count: signupIds.length };
    })
    .filter((t) => t.count >= THEMES.MIN_PEOPLE);
}

/**
 * Rebuild one launch's themes from its summaries. Fewer than THEMES.MIN_PEOPLE summaries: nothing
 * to group, and no call. A failed call counts a try; after THEMES.TRIES the launch waits for
 * THEMES.EVERY more summaries.
 */
export async function buildThemes(ctx: TenantContext, campaignId: string, brandName: string, deps: BuildDeps = {}): Promise<BuildResult> {
  const repo = forTenant(ctx, deps.db);
  const id = voiceThemesDocId(campaignId);
  const before = await repo.voiceThemes.getById(id);
  if (!before?.due) return { ok: false, reason: "not_due" };
  const startNew = before.newSince ?? 0;
  // An erase from here on counts on the record: the write below checks this number.
  let mark = before.erasures ?? 0;
  const at = new Date(deps.nowMs ?? Date.now()).toISOString();
  const rows = await summaryRows(ctx, campaignId, deps.db);
  // What came in while this build ran still counts toward the next one.
  const rest = (cur: VoiceThemesDoc) => Math.max(0, (cur.newSince ?? 0) - startNew);

  if (rows.length < THEMES.MIN_PEOPLE) {
    await repo.voiceThemes.claim(id, (cur) => ({ due: rest(cur) >= THEMES.EVERY, newSince: rest(cur), tries: 0 }));
    return { ok: false, reason: "too_few" };
  }

  const prompt = renderPrompt(THEMES_PROMPT, {
    brand_name: fenced(brandName).replace(/"/g, "'").slice(0, 120),
    summaries: summariesForPrompt(rows),
  });
  const text = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: THEMES_SCHEMA as unknown as Record<string, unknown>,
    timeoutMs: THEMES.TIMEOUT_MS,
    temperature: 0,
    thinkingBudget: 0,
    usage: aiUsage(ctx, "voice_insights", { db: deps.db }),
    region: ctx.region,
  }).catch(() => null);

  if (!text) {
    await repo.voiceThemes.claim(id, (cur) => {
      const tries = (cur.tries ?? 0) + 1;
      // Given up: wait for THEMES.EVERY more summaries before trying again.
      return tries >= THEMES.TRIES ? { due: false, tries: 0, newSince: rest(cur) } : { tries };
    });
    return { ok: false, reason: "no_answer" };
  }

  let themes = checkThemes(parseFirstJson(text), rows);
  const { version } = getPrompt(THEMES_PROMPT);
  // Written only while no erase touched the launch's themes since the build last looked. One did
  // (the person's erase counts on the record before and after it deletes the sign-up): check who is
  // still here, by id, and try again, so an erased sign-up never goes back into a theme.
  for (let round = 0; ; round += 1) {
    const seen = mark;
    const saved = await repo.voiceThemes.claim(id, (cur) =>
      (cur.erasures ?? 0) !== seen
        ? null
        : { themes, chatsRead: rows.length, newSince: rest(cur), due: rest(cur) >= THEMES.EVERY, tries: 0, at, model: TEXT_MODEL, promptVersion: version },
    );
    if (saved) break;
    const now = await repo.voiceThemes.getById(id);
    // The launch went meanwhile, or erases keep landing: the next run builds it again.
    if (!now || round + 1 >= THEMES.WRITE_TRIES) return { ok: false, reason: "busy" };
    mark = now.erasures ?? 0;
    themes = await withoutErased(ctx, campaignId, themes, deps.db);
  }
  if (themes.length) {
    const { stamp } = await learnedFor(ctx, "voice_insights", { promptId: THEMES_PROMPT });
    await countMade(ctx, "voice_insights", stamp, { type: "voice_theme", db: deps.db });
  }
  return { ok: true, themes: themes.length, chatsRead: rows.length };
}

/** The lane's step for one brand: rebuild up to THEMES.PER_RUN launches that are due, while time allows. Returns how many were rebuilt. */
export async function rebuildDueThemes(
  ctx: TenantContext,
  brandName: string,
  opts: { deadlineMs: number; minStartMs: number; clock?: () => number },
  deps: BuildDeps = {},
): Promise<number> {
  const clock = opts.clock ?? Date.now;
  const due = await forTenant(ctx, deps.db).voiceThemes.find({ where: [["due", "==", true]], limit: THEMES.PER_RUN });
  let built = 0;
  for (const d of due) {
    if (opts.deadlineMs - clock() < opts.minStartMs) break;
    const r = await buildThemes(ctx, d.campaignId, brandName, { ...deps, nowMs: clock() }).catch((err: unknown) => {
      console.warn(`[voice-insights] themes failed for ${ctx.tenantId}: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      return null;
    });
    if (r?.ok) built += 1;
  }
  return built;
}
