import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isWorkAddToastEnabled, isWorkEnabled, isWorkSessionLearningEnabled } from "@/lib/work/flags";
import { isWorkRuleId } from "@/lib/work/rules/ids";
import { keptRule } from "@/lib/work/rules/service";
import { RULES_COPY, RULES_HREF, toRepoTask } from "@/lib/work/rules/words";
import { addScreen, screenScope, suggestionScreen } from "@/lib/work/screens";
import { isAgentActionId } from "@/lib/types/agentAction";
import { WORK_MESSAGES } from "@/lib/work/words";
import { TaskForm } from "@/components/admin/work/TaskForm";
import { WorkNote, WorkUnavailable } from "@/components/admin/work/WorkTabs";

export const dynamic = "force-dynamic";

/**
 * Where Edit then add's Cancel goes: Review's Tasks Vizzy suggests, From your coding agents for a
 * coding agent's, or From the weekly retro for one of the retro's cards (LOOPS_RETRO_ENABLED).
 */
const REVIEW_SUGGESTIONS = "/admin/approvals#work_suggestion";
const REVIEW_AGENTS = "/admin/approvals#work_agent";
const REVIEW_RETRO = "/admin/approvals#work_retro";

/**
 * The add page (WORK_ENABLED): the full form for one task, with Connected to and How we'll know it
 * worked. The origin is the person who adds it, set by the server. With `?suggestion=aa_…` it is
 * Edit then add from Review: filled with Vizzy's suggestion, its kind marked Vizzy suggests, and
 * Cancel back to Review; adding writes the task and the suggestion's result together.
 *
 * With `?rule=wr_…` (WORK_SESSION_LEARNING_ENABLED) it starts filled in with a kept rule to put in the
 * repo, from the rules card on Work's Log. The task is the person's own, to change, add or leave.
 *
 * With WORK_ADD_TOAST_ENABLED, adding goes straight back to where Cancel goes (the list, or Review)
 * with a toast that says it was added. Off, the form shows its Added panel with Add another.
 */
export default async function NewWorkTaskPage({ searchParams }: { searchParams: Promise<{ suggestion?: string | string[]; rule?: string | string[] }> }) {
  if (!isWorkEnabled()) notFound();
  const ctx = await requireAdminContext();
  const gate = await screenScope(ctx);
  if (!gate.ok) return <WorkUnavailable message={gate.message} />;
  const sp = await searchParams;
  const id = typeof sp.suggestion === "string" ? sp.suggestion : null;
  const addToast = isWorkAddToastEnabled();
  if (id !== null) {
    const r = isAgentActionId(id) ? await suggestionScreen(gate.scope, id) : { ok: false as const, message: WORK_MESSAGES.suggestion_missing };
    if (!r.ok) {
      return (
        <div className="mx-auto max-w-3xl space-y-4">
          <h1 className="text-xl font-semibold">Add a task</h1>
          <WorkNote tone="warn">
            {r.message}{" "}
            {"task" in r && r.task ? (
              <Link href={`/admin/work/${r.task.ref}`} className="font-medium underline underline-offset-4">
                Open #{r.task.ref}
              </Link>
            ) : (
              <Link href={REVIEW_SUGGESTIONS} className="font-medium underline underline-offset-4">
                Open Review
              </Link>
            )}
          </WorkNote>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-6xl">
        <TaskForm
          screen={r.screen}
          suggestion={r.screen.suggestion}
          cancelHref={r.screen.suggestion.retro ? REVIEW_RETRO : r.screen.suggestion.agent ? REVIEW_AGENTS : REVIEW_SUGGESTIONS}
          addToast={addToast}
        />
      </div>
    );
  }
  const ruleId = typeof sp.rule === "string" && isWorkSessionLearningEnabled() ? sp.rule : null;
  const [screen, rule] = await Promise.all([addScreen(gate.scope), ruleId !== null && isWorkRuleId(ruleId) ? keptRule(gate.scope, ruleId) : null]);
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      {ruleId !== null && !rule ? <WorkNote tone="warn">{RULES_COPY.notKept}</WorkNote> : null}
      <TaskForm screen={screen} addToast={addToast} {...(rule ? { start: toRepoTask(rule.words, rule.held), cancelHref: RULES_HREF } : {})} />
    </div>
  );
}
