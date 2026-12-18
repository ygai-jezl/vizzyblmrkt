"use client";

import { useEffect, useRef } from "react";
import { BLOCK_LIMITS, HIDEABLE_BLOCKS, type Block, type HideableKind, type PageDraft } from "@/lib/sites/blocks/schema";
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
  hidden: (kind: HideableKind, hidden: boolean) => void;
  addQuote: () => void;
  removeQuote: (index: number) => void;
  addQuestion: () => void;
  removeQuestion: (index: number) => void;
  /** How it works's steps and Benefits' items. */
  addEntry: (blockId: string) => void;
  removeEntry: (blockId: string, index: number) => void;
  moveEntryUp: (blockId: string, index: number) => void;
  /** Open the picture picker for the Hero or an Image band (the full editor); none without it. */
  choosePicture?: (blockId: string) => void;
  /** The block the picture picker is open for: the picker holds its description meanwhile. */
  picking?: string | null;
  /** Whether a picture the draft holds was deleted since, so the page draws none for it. */
  pictureGone?: (pictureId: string) => boolean;
}

/**
 * The Hero's and the Image band's picture: Choose a picture, which opens the picker, then what the
 * picture shows, or that it was deleted since. While the picker is open for the block, the picker
 * holds the description, so there is one field of that name.
 */
function PictureFields({ block, p, on }: { block: Extract<Block, { kind: "hero" | "image_band" }>; p: { blockId: string; problems: DraftProblem[]; on: PanelActions }; on: PanelActions }) {
  const picture = block.picture ?? null;
  const gone = picture !== null && (on.pictureGone?.(picture.id) ?? false);
  const choose = on.choosePicture;
  return (
    <>
      {choose ? (
        <Button onClick={() => choose(block.id)} data-yge-choose={block.id}>
          {picture && !gone ? W.changePicture : W.choosePicture}
        </Button>
      ) : null}
      {picture && gone ? (
        <p className="text-xs text-neutral-500" data-yge-picture-gone="">
          {W.pictureGone}
        </p>
      ) : picture && on.picking !== block.id ? (
        <TextField {...p} path="picture.description" label={F.pictureDescription} value={picture.description} max={BLOCK_LIMITS.pictureDescription} hint={W.pictureDescriptionNote} />
      ) : !picture && block.kind === "image_band" ? (
        <p className="text-xs text-neutral-500">{W.noPicture}</p>
      ) : null}
    </>
  );
}

/** Where the keyboard goes after the panel draws again: a field or button, by its id. */
type FocusAfter = (id: string) => void;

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
  const kind = block.kind as HideableKind;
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

/** The words for How it works's steps or Benefits' items. */
const ENTRY_WORDS = {
  steps: { title: F.stepTitle, line: F.stepLine, titleMax: BLOCK_LIMITS.stepTitle, lineMax: BLOCK_LIMITS.stepLine, min: BLOCK_LIMITS.stepsMin, max: BLOCK_LIMITS.steps, add: W.addStep, remove: W.removeStep, up: W.moveStepUp, full: W.stepsFull, few: W.stepsFew },
  items: { title: F.benefitTitle, line: F.benefitLine, titleMax: BLOCK_LIMITS.benefitTitle, lineMax: BLOCK_LIMITS.benefitLine, min: BLOCK_LIMITS.benefitsMin, max: BLOCK_LIMITS.benefits, add: W.addBenefit, remove: W.removeBenefit, up: W.moveBenefitUp, full: W.benefitsFull, few: W.benefitsFew },
} as const;

/**
 * How it works's steps or Benefits' items, each a title and a line, with Add, Move up and Remove
 * kept within two to four, all by keyboard: after each, the keyboard goes to the step it moved,
 * the one added, or the one before the one removed.
 */
function EntryFields({
  blockId,
  list,
  entries,
  problems,
  on,
  focusAfter,
}: {
  blockId: string;
  list: keyof typeof ENTRY_WORDS;
  entries: ReadonlyArray<{ title: string; line: string }>;
  problems: DraftProblem[];
  on: PanelActions;
  focusAfter: FocusAfter;
}) {
  const w = ENTRY_WORDS[list];
  const p = { blockId, problems, on };
  const titleId = (i: number) => panelFieldId(blockId, `${list}.${i}.title`);
  const upId = (i: number) => `${panelFieldId(blockId, `${list}.${i}`)}-up`;
  return (
    <>
      {entries.map((entry, i) => {
        const n = i + 1;
        return (
          <div key={i} className="space-y-2 rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
            <TextField {...p} path={`${list}.${i}.title`} label={sitePageLine(w.title, { n })} value={entry.title} max={w.titleMax} />
            <TextField {...p} path={`${list}.${i}.line`} label={sitePageLine(w.line, { n })} value={entry.line} max={w.lineMax} multiline />
            <div className="flex flex-wrap gap-2">
              {i > 0 ? (
                <Button
                  id={upId(i)}
                  onClick={() => {
                    focusAfter(i - 1 > 0 ? upId(i - 1) : titleId(0));
                    on.moveEntryUp(blockId, i);
                  }}
                >
                  {sitePageLine(w.up, { n })}
                </Button>
              ) : null}
              {entries.length > w.min ? (
                <Button
                  tone="danger"
                  onClick={() => {
                    focusAfter(titleId(Math.max(0, i - 1)));
                    on.removeEntry(blockId, i);
                  }}
                >
                  {sitePageLine(w.remove, { n })}
                </Button>
              ) : null}
            </div>
          </div>
        );
      })}
      {entries.length < w.max ? (
        <Button
          onClick={() => {
            focusAfter(titleId(entries.length));
            on.addEntry(blockId);
          }}
        >
          {w.add}
        </Button>
      ) : (
        <p className="text-xs text-neutral-500">{w.full}</p>
      )}
      {entries.length <= w.min ? <p className="text-xs text-neutral-500">{w.few}</p> : null}
    </>
  );
}

function BlockFields({ block, problems, on, focusAfter }: { block: Block; problems: DraftProblem[]; on: PanelActions; focusAfter: FocusAfter }) {
  const p = { blockId: block.id, problems, on };
  switch (block.kind) {
    case "hero":
      return (
        <>
          <TextField {...p} path="eyebrow" label={F.eyebrow} value={block.eyebrow} max={BLOCK_LIMITS.eyebrow} />
          <TextField {...p} path="heading" label={F.heading} value={block.heading} max={BLOCK_LIMITS.heading} />
          <TextField {...p} path="lede" label={F.lede} value={block.lede} max={BLOCK_LIMITS.lede} multiline />
          <TextField {...p} path="button" label={F.button} value={block.button} max={BLOCK_LIMITS.button} />
          <PictureFields block={block} p={p} on={on} />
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
          {block.quotes.length < BLOCK_LIMITS.quotes ? <Button onClick={on.addQuote} data-yge-new-item={block.id}>
              {W.addQuote}
            </Button> : <p className="text-xs text-neutral-500">{W.quotesFull}</p>}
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
          {block.items.length < BLOCK_LIMITS.questions ? <Button onClick={on.addQuestion} data-yge-new-item={block.id}>
              {W.addQuestion}
            </Button> : <p className="text-xs text-neutral-500">{W.questionsFull}</p>}
        </>
      );
    case "problem":
      return (
        <>
          <TextField {...p} path="heading" label={F.sectionHeading} value={block.heading} max={BLOCK_LIMITS.sectionHeading} />
          <TextField {...p} path="body" label={F.paragraph} value={block.body} max={BLOCK_LIMITS.paragraph} multiline />
        </>
      );
    case "how_it_works":
      return (
        <>
          <TextField {...p} path="heading" label={F.sectionHeading} value={block.heading} max={BLOCK_LIMITS.sectionHeading} />
          <EntryFields blockId={block.id} list="steps" entries={block.steps} problems={problems} on={on} focusAfter={focusAfter} />
        </>
      );
    case "benefits":
      return (
        <>
          <TextField {...p} path="heading" label={F.sectionHeading} value={block.heading} max={BLOCK_LIMITS.sectionHeading} />
          <EntryFields blockId={block.id} list="items" entries={block.items} problems={problems} on={on} focusAfter={focusAfter} />
        </>
      );
    case "leaderboard":
    case "status_check":
      return (
        <>
          <TextField {...p} path="heading" label={F.sectionHeading} value={block.heading} max={BLOCK_LIMITS.shortHeading} />
          <TextField {...p} path="line" label={F.sectionLine} value={block.line} max={BLOCK_LIMITS.shortLine} multiline />
          <p className="text-xs text-neutral-500">{block.kind === "leaderboard" ? W.leaderboardNote : W.statusNote}</p>
        </>
      );
    case "image_band":
      return (
        <>
          <PictureFields block={block} p={p} on={on} />
          <TextField {...p} path="caption" label={F.caption} value={block.caption} max={BLOCK_LIMITS.caption} />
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
 * and hide for every block that can be hidden, and quotes, questions, steps and benefits added or
 * removed within their limits: the whole page can be changed with the keyboard alone, and a field
 * that won't save says why.
 */
export function BlockPanel({ draft, problems, on }: { draft: PageDraft; problems: DraftProblem[]; on: PanelActions }) {
  // After a step is added, moved or removed, the keyboard goes to it once the panel draws again.
  const focusId = useRef<string | null>(null);
  const focusAfter: FocusAfter = (id) => {
    focusId.current = id;
  };
  useEffect(() => {
    const id = focusId.current;
    if (!id) return;
    focusId.current = null;
    document.getElementById(id)?.focus();
  });
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">{W.fieldsTitle}</h3>
      <p className="text-xs text-neutral-500">{W.emptyNote}</p>
      {draft.blocks.map((block) => (
        <fieldset key={block.id} data-yge-fields={block.id} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <legend className="px-1 text-sm font-semibold">{W.blocks[block.kind]}</legend>
          <ShowToggle block={block} on={on} />
          {"hidden" in block && block.hidden ? null : <BlockFields block={block} problems={problems} on={on} focusAfter={focusAfter} />}
        </fieldset>
      ))}
    </div>
  );
}
