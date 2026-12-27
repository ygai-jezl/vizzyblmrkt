"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Lightbulb, Sparkles } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { draftOfMeasure, measureInputOf, measureProblems, type MeasureDraft } from "@/lib/work/form";
import { suggestMeasureKind, type KindHabits } from "@/lib/work/measureKind";
import { lookWords, MEASURE_KIND_LABEL, measureHint, measureWhat, proposedLine, WORK_COPY, type LookFrom, type OperatorCounting } from "@/lib/work/screenWords";
import type { Measure, ThenMeasure, WorkTask } from "@/lib/work/types";
import type { MeaningKey } from "@/lib/metrics/meanings";
import type { ProductOption } from "@/lib/work/screens";
import { MeasurePicker } from "./MeasurePicker";
import { useRowEditor } from "./rowEditors";
import { useFocusSwap } from "./useFocusSwap";

type Part = Exclude<Measure, { kind: "done" }> | ThenMeasure;

function PartView({
  p,
  label,
  connection,
  event,
  from,
}: {
  p: Part;
  label: string;
  connection: (id: string) => string | undefined;
  event: (connectionId: string, name: string) => string | undefined;
  from: LookFrom;
}) {
  return (
    <div className="space-y-0.5">
      <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{label}</p>
      <p className="font-medium">{MEASURE_KIND_LABEL[p.kind]}</p>
      <p className="text-neutral-600 dark:text-neutral-300">{measureWhat(p, { connection, event })}</p>
      <p className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
        {p.kind === "moves" ? (
          <span className="inline-flex items-center gap-0.5">
            {p.direction === "down" ? <ArrowDown size={12} aria-hidden /> : <ArrowUp size={12} aria-hidden />}
            {p.direction === "down" ? "Down" : "Up"}
          </span>
        ) : null}
        <span>{lookWords(p.look, from)}</span>
      </p>
    </div>
  );
}

/**
 * How we'll know it worked, on the task page: the kind of win, what it counts or the number and its
 * direction, when to look (from Done, or with Work's delivery line from the later of Done and On for
 * users), the optional then, and the suggested kind beside the one kept. Change
 * opens the same picker as the add page, on the measure as it is now (never one read before the
 * page last read itself again); the server proposes the kind again and keeps both.
 */
export function MeasureSection({
  task,
  onSave,
  busy,
  products,
  meanings,
  operator,
  counting = null,
  runsInApp,
  word,
  oneBrand,
  ideaWords,
  kindHabits,
  from = "done",
}: {
  task: WorkTask;
  onSave: (m: ReturnType<typeof measureInputOf>) => Promise<boolean>;
  busy: boolean;
  products: ProductOption[] | null;
  meanings: MeaningKey[];
  operator: boolean;
  /** What Work can count for an operator's purpose, type or loop kind on this copy. */
  counting?: OperatorCounting | null;
  runsInApp: boolean;
  word: string | null;
  oneBrand: boolean;
  /** This copy calls a launch an idea: the rule's reason says so. */
  ideaWords: boolean;
  /** The kinds of win the task's brand's team keeps setting over the rule. */
  kindHabits?: KindHabits;
  /** Where a look by days counts from: Done, or with the delivery line on the later of Done and On for users. */
  from?: LookFrom;
}) {
  const m = task.measure;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<MeasureDraft>(() => draftOfMeasure(m));
  const [seed, setSeed] = useState<MeasureDraft>(() => draftOfMeasure(m));
  const focus = useFocusSwap(editing);
  const open = () => {
    const d = draftOfMeasure(m);
    setDraft(d);
    setSeed(d);
    setEditing(true);
  };
  // In the open row on Work's list: a picked measure not saved yet is asked about before it goes.
  useRowEditor("measure", editing ? { label: WORK_COPY.measureTitle, dirty: JSON.stringify(draft) !== JSON.stringify(seed), close: () => setEditing(false) } : null);
  const connection = (id: string) => products?.find((p) => p.id === id)?.name;
  // An event as the picker names it: its catalog label, else its name.
  const event = (connectionId: string, name: string) => {
    const e = products?.find((p) => p.id === connectionId)?.events.find((x) => x.name === name);
    return e && e.label !== e.name ? e.label : undefined;
  };
  const suggestion = suggestMeasureKind({ title: task.title, description: task.description, stage: task.stage, brandId: task.brandId, ideaId: task.ideaId, typedLinks: task.typedLinks, oneBrand, ideaWords, habits: kindHabits });
  if (editing) {
    return (
      <div ref={focus.form} className="space-y-3">
        <MeasurePicker idPrefix="wk-t-ms" value={draft} onChange={setDraft} suggestion={suggestion} products={products} meanings={meanings} operator={operator} counting={counting} runsInApp={runsInApp} word={word} />
        <div className="flex gap-2">
          <Button
            tone="primary"
            disabled={busy || measureProblems(draft).length > 0}
            onClick={async () => {
              if (await onSave(measureInputOf(draft))) setEditing(false);
            }}
          >
            {busy ? "Saving…" : "Save"}
          </Button>
          <Button onClick={() => setEditing(false)}>Cancel</Button>
        </div>
      </div>
    );
  }
  if (!m) {
    return (
      <div className="space-y-2 text-sm">
        <p className="text-neutral-500 dark:text-neutral-400">{WORK_COPY.measureNone}</p>
        <span ref={focus.opener}>
          <Button onClick={open}>Add a measure</Button>
        </span>
      </div>
    );
  }
  const proposed = proposedLine(m);
  const hint = measureHint(task, m);
  return (
    <div className="space-y-3 text-sm">
      {m.kind === "done" ? (
        <p className="flex items-start gap-1.5">
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0 text-green-600" />
          <span>
            <strong>Done is the win.</strong> {WORK_COPY.measureDone}
          </span>
        </p>
      ) : (
        <>
          <PartView p={m} label="Kind of win" connection={connection} event={event} from={from} />
          {m.then ? <PartView p={m.then} label={`Then: ${MEASURE_KIND_LABEL[m.then.kind]}`} connection={connection} event={event} from={from} /> : null}
          {hint ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{hint}</p> : null}
        </>
      )}
      {proposed ? (
        <p className="flex items-start gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
          {m.proposed?.by === "vizzy" ? <Sparkles size={12} aria-hidden className="mt-0.5 shrink-0 text-sky-600" /> : <Lightbulb size={12} aria-hidden className="mt-0.5 shrink-0" />}
          <span>{proposed}</span>
        </p>
      ) : null}
      <span ref={focus.opener}>
        <Button onClick={open}>Change</Button>
      </span>
    </div>
  );
}
