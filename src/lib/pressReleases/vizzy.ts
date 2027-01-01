import { planHref, recordPlanDraft } from "@/lib/agentRecord/drafts";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { skillsSaid } from "@/lib/brandSkills/writers/said";
import type { CanvasAuthorOutcome } from "@/lib/canvas/types";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { updateContentPlan } from "@/lib/tenant/workspaceContent";
import type { ContentPlan } from "@/lib/types/contentPlan";
import type { Workspace } from "@/lib/types/workspace";
import { brandToday } from "./brand";
import { checksOn } from "./checks";
import { fillRelease, reviseRelease, type FillReleaseDeps } from "./fill";
import { isRelease } from "./kind";
import { whatIsMissing } from "./missing";
import { hasWords, type Release } from "./types";
import { RELEASE_CHAT_WORDS as SAY, RELEASE_PAGE_WORDS } from "./words";

/**
 * A press release in Vizzy's chat (PRESS_RELEASES_ENABLED, Work task 116): what Vizzy is told about one,
 * and what comes back when it has one drafted or changed through the `content_plan` canvas kind. It
 * can't approve one, say that somebody agreed to a quote, or publish anything, and it is never told
 * who the press contact is. A change to an approved release takes the approval off.
 */

/** What is left to do on a release, and what to look at, in the words its page says them. Whether there is a press contact is for the page to say. */
export function whatIsLeft(release: Release, today: string): { toDo: string[]; look: string[] } {
  return {
    toDo: [...new Set(whatIsMissing(release).map(({ say }) => say))],
    look: checksOn(release, { contact: true, today }).flatMap(({ ok, say }) => (ok ? [] : [say])),
  };
}

/** The page a release is on. */
export const releaseHref = (workspaceId: string, planId: string): string => `${planHref(workspaceId, planId)}/release`;

const list = (things: readonly string[]) => (things.length > 1 ? `${things.slice(0, -1).join(", ")} and ${things.at(-1)}` : things.join(""));
type Block = Release["blocks"][number];
const wordsIn = (b: Block) => (b.kind === "words" ? b.text : [b.words, b.person, b.role].join("\n"));
/** "2 paragraphs", then "1 quote": whichever there are. */
function counted(blocks: readonly Block[]): string[] {
  const quotes = blocks.filter((b) => b.kind === "quote").length;
  const paragraphs = blocks.length - quotes;
  return [...(paragraphs ? [SAY.paragraphs(paragraphs)] : []), ...(quotes ? [SAY.quotes(quotes)] : [])];
}

/** What is different, from the two releases and never from what the AI says it did. */
export function whatChanged(was: Release, now: Release): string[] {
  const before = new Map(was.blocks.map((b) => [b.id, b]));
  const after = new Set(now.blocks.map((b) => b.id));
  const parts = (Object.keys(SAY.parts) as Array<keyof typeof SAY.parts>).filter((part) => was[part] !== now[part]).map((part) => SAY.parts[part]);
  const changed = [...parts, ...counted(now.blocks.filter((b) => before.has(b.id) && wordsIn(before.get(b.id)!) !== wordsIn(b)))];
  const added = counted(now.blocks.filter((b) => !before.has(b.id)));
  const removed = counted(was.blocks.filter((b) => !after.has(b.id)));
  const order = (blocks: readonly Block[], other: { has: (id: string) => boolean }) => blocks.flatMap((b) => (other.has(b.id) ? [b.id] : [])).join();
  return [
    ...(changed.length ? [SAY.changed(list(changed))] : []),
    ...(added.length ? [SAY.added(list(added))] : []),
    ...(removed.length ? [SAY.removed(list(removed))] : []),
    ...(order(was.blocks, after) !== order(now.blocks, before) ? [SAY.moved] : []),
  ];
}

interface From {
  workspace: Pick<Workspace, "id" | "name">;
  plan: ContentPlan;
}

/** What Vizzy gets back for a release: what was done, then what is left. */
async function answer(ctx: TenantContext, { workspace, plan }: From, said: string[], done: Pick<Extract<CanvasAuthorOutcome, { ok: true }>, "saved" | "notBuilt">, { db, now }: FillReleaseDeps): Promise<CanvasAuthorOutcome> {
  const release = plan.graph.nodes.find((n) => isRelease(plan, n))?.release;
  const left = release && hasWords(release) ? whatIsLeft(release, brandToday(await getTenantById(ctx.tenantId, db), now?.())) : null;
  const url = releaseHref(workspace.id, plan.id);
  return {
    ok: true,
    id: plan.id,
    status: plan.status,
    url,
    summary: [...said, ...(left ? [left.toDo.length ? SAY.toDo(left.toDo) : release!.approved ? "" : SAY.ready, left.look.length ? SAY.look(left.look) : ""] : []), SAY.end].filter(Boolean).join(" "),
    warnings: [],
    card: { kind: "content_plan", id: plan.id, title: plan.name, subtitle: workspace.name, url, stats: [], warnings: left?.toDo.length ?? 0, note: SAY.note, cta: SAY.open },
    ...done,
  };
}

/** A release Vizzy has just had drafted. */
export async function draftedRelease(ctx: TenantContext, from: From, deps: FillReleaseDeps = {}): Promise<CanvasAuthorOutcome> {
  const { workspace, plan } = from;
  const node = plan.graph.nodes.find((n) => isRelease(plan, n));
  if (!node?.release) return answer(ctx, from, [SAY.notWritten(plan.name, workspace.name)], { saved: "none", notBuilt: "needs_writing" }, deps);
  const skills = isBrandSkillsWritersEnabled() ? skillsSaid(node.skills).trim() : "";
  return answer(ctx, from, [SAY.drafted(plan.name, workspace.name), skills, ...(node.warnings.includes("ideas_unread") ? [RELEASE_PAGE_WORDS.ideasUnread] : [])], { saved: "none" }, deps);
}

/** Why a release stays as it is, as Vizzy passes it on. Anything else is worth trying again. */
const LOCKED: Record<string, string> = { not_included: SAY.notIncluded, changed: SAY.meanwhile, unreadable: SAY.unreadable, too_long: SAY.full, too_big: SAY.full };
const locked = (issues: string[]): CanvasAuthorOutcome => ({ ok: false, status: 409, error: "nodes_locked", issues });

/** Vizzy has a release changed the way somebody asked. One with nothing in it yet, or with nothing to go by but "again", is written whole. */
export async function changeFromChat(ctx: TenantContext, { nodeIds, change, ...from }: From & { workspace: Workspace; nodeIds: readonly string[]; change: string }, deps: FillReleaseDeps): Promise<CanvasAuthorOutcome> {
  const { workspace, plan } = from;
  const node = plan.graph.nodes.find((n) => isRelease(plan, n));
  const others = nodeIds.filter((id) => id !== node?.id);
  if (!node || others.length) return locked(others.map((id) => `${id}: not in this plan`));
  const was = node.release && hasWords(node.release) ? node.release : null;

  const done = was && change ? await reviseRelease(ctx, { workspace, plan, node, stored: was, change }, deps) : await fillRelease(ctx, { workspace, plan, node }, { ...deps, asked: change });
  if (!done.ok) return LOCKED[done.error] ? locked([LOCKED[done.error]!]) : { ok: false, status: done.status, error: done.error };

  const now = { workspace, plan: done.plan };
  const stays = "stays" in done && done.stays ? [SAY.stays] : [];
  // Nothing was saved: no new draft waits for anybody, and an approval stands.
  if (was && done.release === was) return answer(ctx, now, [SAY.same, ...stays], { saved: "none", notBuilt: "unchanged" }, deps);
  await updateContentPlan(ctx, workspace.id, plan.id, { agentRevision: (plan.agentRevision ?? 0) + 1 }, deps.db);
  await recordPlanDraft(ctx, workspace.id, done.plan, "vizzy", { db: deps.db });
  if (!was) return draftedRelease(ctx, now, deps);
  const changed = whatChanged(was, done.release);
  return answer(ctx, now, [...(changed.length ? [...changed, SAY.rest] : [SAY.same]), ...stays, ...(was.approved && !done.release.approved ? [SAY.again] : [])], { saved: "rewritten" }, deps);
}
