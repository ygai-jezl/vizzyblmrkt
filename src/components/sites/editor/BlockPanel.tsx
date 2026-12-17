"use client";

import { BLOCK_LIMITS, HIDEABLE_BLOCKS, type Block, type PageDraft } from "@/lib/sites/blocks/schema";
import { SITE_EDITOR_WORDS as W, sitePageLine } from "@/lib/sites/words";
import { Button, inputClass } from "@/components/admin/connect/ui";
import type { DraftProblem } from "./draftEdits";

const F = W.fields;

/** What a field that won't save says. */
export function problemLine(problem: string): string {
  if (problem === "link_not_safe") return W.linkProblem;
  if (problem === "count_missing") return W.countProblem;
  return W.invalid;
}

/** A field's id in the panel, so its label and its problem point at it. */
export function panelFieldId(blockId: string, path: string): string {
  return `yge-${blockId}-${path.replace(/\./g, "-")}`;
}

export interface PanelActions {
  field: (blockId: string, path: string, text: string) => void;
  hidden: (kind: "count" | "proof" | "faq", hidden: boolean) => void;
  addQuote: () => void;
  removeQuote: (index: number) => void;
  addQuestion: () => void;
  removeQuestion: (index: number) => void;
}

function TextField({
  blockId,
  path,
  label,
  value,
  max,
  multiline = false,
  hint,
  problems,
  on,
}: {
  blockId: string;
  path: string;
  label: string;
  value: string;
  max: number;
  multiline?: boolean;
  hint?: string;
  problems: DraftProblem[];
  on: PanelActions;
}) {
  const id = panelFieldId(blockId, path);
  const problem = problems.find((p) => p.blockId === blockId && p.path === path);
  const describedBy = [hint ? `${id}-hint` : null, problem ? `${id}-problem` : null].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    value,
    maxLength: max,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": describedBy,
    className: `${inputClass}${problem ? " border-red-500 dark:border-red-500" : ""}`,
  };
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-neutral-600 dark:text-neutral-400">
        {label}
      </label>
      {multiline ? (
        <textarea {...common} rows={3} onChange={(e) => on.field(blockId, path, e.target.value)} />
      ) : (
        <input {...common} type="text" onChange={(e) => on.field(blockId, path, e.target.value.replace(/[\r\n]+/g, " "))} />
      )}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-neutral-500">
          {hint}
        </p>
      ) : null}
      {problem ? (
        <p id={`${id}-problem`} className="text-xs text-red-600 dark:text-red-400">
          {problemLine(problem.problem)}
        </p>
      ) : null}
    </div>
  );
}

function ShowToggle({ block, on }: { block: Block; on: PanelActions }) {
  if (!("hidden" in block) || !HIDEABLE_BLOCKS.includes(block.kind)) return null;
  const kind = block.kind as "count" | "proof" | "faq";
  return (
    <div className="space-y-1">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!block.hidden} onChange={(e) => on.hidden(kind, !e.target.checked)} />
        {W.show}
      </label>
      {block.hidden ? <p className="text-xs text-neutral-500">{W.hiddenNote}</p> : null}
    </div>
  );
}

function BlockFields({ block, problems, on }: { block: Block; problems: DraftProblem[]; on: PanelActions }) {
  const p = { blockId: block.id, problems, on };
  switch (block.kind) {
    case "hero":
      return (
        <>
          <TextField {...p} path="eyebrow" label={F.eyebrow} value={block.eyebrow} max={BLOCK_LIMITS.eyebrow} />
          <TextField {...p} path="heading" label={F.heading} value={block.heading} max={BLOCK_LIMITS.heading} />
          <TextField {...p} path="lede" label={F.lede} value={block.lede} max={BLOCK_LIMITS.lede} multiline />
          <TextField {...p} path="button" label={F.button} value={block.button} max={BLOCK_LIMITS.button} />
        </>
      );
    case "waitlist":
      return (
        <>
          <TextField {...p} path="heading" label={F.waitlistHeading} value={block.heading} max={BLOCK_LIMITS.waitlistHeading} />
          <TextField {...p} path="line" label={F.waitlistLine} value={block.line} max={BLOCK_LIMITS.waitlistLine} multiline />
          <p className="text-xs text-neutral-500">{W.formNote}</p>
        </>
      );
    case "count":
      return <TextField {...p} path="line" label={F.countLine} value={block.line} max={BLOCK_LIMITS.countLine} hint={W.countHint} />;
    case "proof":
      return (
        <>
          {block.quotes.map((q, i) => {
            const n = i + 1;
            return (
              <div key={i} className="space-y-2 rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                <TextField {...p} path={`quotes.${i}.quote`} label={sitePageLine(F.quote, { n })} value={q.quote} max={BLOCK_LIMITS.quote} multiline />
                <TextField {...p} path={`quotes.${i}.name`} label={sitePageLine(F.quoteName, { n })} value={q.name} max={BLOCK_LIMITS.quoteName} />
                <TextField {...p} path={`quotes.${i}.from`} label={sitePageLine(F.quoteFrom, { n })} value={q.from} max={BLOCK_LIMITS.quoteFrom} />
                <Button tone="danger" onClick={() => on.removeQuote(i)}>
                  {sitePageLine(W.removeQuote, { n })}
                </Button>
              </div>
            );
          })}
          {block.quotes.length < BLOCK_LIMITS.quotes ? <Button onClick={on.addQuote}>{W.addQuote}</Button> : <p className="text-xs text-neutral-500">{W.quotesFull}</p>}
        </>
      );
    case "faq":
      return (
        <>
          {block.items.map((q, i) => {
            const n = i + 1;
            return (
              <div key={i} className="space-y-2 rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
                <TextField {...p} path={`items.${i}.question`} label={sitePageLine(F.question, { n })} value={q.question} max={BLOCK_LIMITS.question} />
                <TextField {...p} path={`items.${i}.answer`} label={sitePageLine(F.answer, { n })} value={q.answer} max={BLOCK_LIMITS.answer} multiline />
                <Button tone="danger" onClick={() => on.removeQuestion(i)}>
                  {sitePageLine(W.removeQuestion, { n })}
                </Button>
              </div>
            );
          })}
          {block.items.length < BLOCK_LIMITS.questions ? <Button onClick={on.addQuestion}>{W.addQuestion}</Button> : <p className="text-xs text-neutral-500">{W.questionsFull}</p>}
        </>
      );
    case "footer":
      return (
        <>
          <TextField {...p} path="line" label={F.footerLine} value={block.line} max={BLOCK_LIMITS.footerLine} multiline />
          <TextField {...p} path="contact" label={F.contact} value={block.contact} max={BLOCK_LIMITS.contact} hint={W.linkProblem} />
        </>
      );
  }
}

/**
 * Every field of the page as a labelled input, block by block (SITES_EDITOR_ENABLED), with show
 * and hide for Count, Proof and FAQ, and quotes and questions added or removed within their limits:
 * the whole page can be changed with the keyboard alone, and a field that won't save says why.
 */
export function BlockPanel({ draft, problems, on }: { draft: PageDraft; problems: DraftProblem[]; on: PanelActions }) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">{W.fieldsTitle}</h3>
      <p className="text-xs text-neutral-500">{W.emptyNote}</p>
      {draft.blocks.map((block) => (
        <fieldset key={block.id} data-yge-fields={block.id} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <legend className="px-1 text-sm font-semibold">{W.blocks[block.kind]}</legend>
          <ShowToggle block={block} on={on} />
          {"hidden" in block && block.hidden ? null : <BlockFields block={block} problems={problems} on={on} />}
        </fieldset>
      ))}
    </div>
  );
}
