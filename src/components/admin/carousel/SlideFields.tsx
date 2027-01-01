"use client";

import { Plus } from "lucide-react";
import { Button, Toggle } from "@/components/admin/connect/ui";
import { changeCuts, KINDS, tryKind, type SlideOf, type Tried } from "@/lib/carousel/edit";
import { CAROUSEL_LIMITS as L, cutsOn, type CarouselSlide, type Figure } from "@/lib/carousel/types";
import { FIELD_WORDS as W, KIND_WORDS } from "@/lib/carousel/words";
import { Amount, Choice, Item, Text } from "./fields";
import type { Shelf } from "./pictures";
import { SlidePictures } from "./SlidePictures";

interface Fields<S> {
  slide: S;
  /** Changes some of it. `typing` names the text somebody types in, so a burst of typing is one step of Undo. */
  change: (part: Partial<S>, typing?: string) => void;
}

/** Everything a slide says and shows, to change. */
export function SlideFields({
  slide,
  onChange,
  shelf,
  tried,
  alt,
  onSuggest,
  working,
}: {
  slide: CarouselSlide;
  /** Changes the slide from how it is by then, so a picture that took a moment to open can't bring old words back. */
  onChange: (make: (slide: CarouselSlide) => CarouselSlide, typing?: string) => void;
  shelf: Shelf;
  /** What each slide was before somebody looked at it as other kinds. It outlives a look at another slide. */
  tried: Map<string, Tried>;
  /** What its pictures show, as Brand says it. */
  alt?: string;
  /** Has Vizzy choose what its pictures show, when it can. */
  onSuggest?: () => void;
  /** Vizzy is changing a slide already. */
  working?: boolean;
}) {
  const change = (part: object, typing?: string) => onChange((now) => ({ ...now, ...part }) as CarouselSlide, typing);
  const cuts = cutsOn(slide);
  const madeUp = cuts.some((cut) => shelf.pictures?.find(({ id }) => id === cut.picture)?.madeUp);
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Kind slide={slide} tried={tried} onChange={(next) => onChange(() => next)} />
        <p className="text-xs text-neutral-500">{KIND_WORDS[slide.kind].about}</p>
      </div>
      {slide.kind === "numbers" ? (
        <Numbers slide={slide} change={change} />
      ) : (
        <>
          <Text label={W.headline} hint={W.headlineHint} value={slide.headline} most={L.headline} lines={2} onChange={(headline) => change({ headline }, "headline")} />
          <Text label={W.line} value={slide.line} most={L.line} lines={2} onChange={(line) => change({ line }, "line")} />
        </>
      )}
      {slide.kind === "cover" || slide.kind === "screens" || slide.kind === "phone" ? (
        <SlidePictures kind={slide.kind} cuts={cuts} onChange={(make, typing) => onChange((now) => changeCuts(now, make), typing)} shelf={shelf} onSuggest={onSuggest} working={working} />
      ) : null}
      {slide.kind === "words" ? <Points slide={slide} change={change} /> : null}
      {slide.kind === "close" ? <Close slide={slide} change={change} /> : null}
      {slide.kind === "numbers" || slide.kind === "close" ? (
        <div className="grid grid-cols-2 gap-2">
          <Text label={W.footLeft} value={slide.footLeft} most={L.foot} onChange={(footLeft) => change({ footLeft }, "footLeft")} />
          <Text label={W.footRight} value={slide.footRight} most={L.foot} onChange={(footRight) => change({ footRight }, "footRight")} />
        </div>
      ) : (
        <Text label={W.note} hint={madeUp ? W.noteMadeUp : W.noteHint} value={slide.note} most={L.note} onChange={(note) => change({ note }, "note")} />
      )}
      <Extras slide={slide} change={change} alt={cuts.length ? (alt ?? "") : undefined} />
    </div>
  );
}

export function Kind({ slide, tried, onChange }: { slide: CarouselSlide; tried: Map<string, Tried>; onChange: (slide: CarouselSlide) => void }) {
  return (
    <Choice
      hidden
      label={W.kind}
      options={KINDS.map((id) => ({ id, name: KIND_WORDS[id].name }))}
      value={slide.kind}
      onChange={(kind) => {
        const next = tryKind(tried.get(slide.id) ?? { slide, now: slide }, slide, kind);
        tried.set(slide.id, next);
        onChange(next.now);
      }}
    />
  );
}

function Numbers({ slide, change }: Fields<SlideOf<"numbers">>) {
  const { figures, chart } = slide;
  const setFigure = (i: number, part: Partial<Figure>) => change({ figures: figures.map((f, k) => (k === i ? { ...f, ...part } : f)) }, `figure.${i}.${Object.keys(part)[0]}`);
  type Chart = NonNullable<typeof chart>;
  const setChart = (part: Partial<Chart>, typing?: string) => change({ chart: { title: "", bars: [], ...chart, ...part } }, typing && `chart.${typing}`);
  const setBar = (i: number, part: Partial<Chart["bars"][number]>, typing?: string) => setChart({ bars: chart!.bars.map((b, k) => (k === i ? { ...b, ...part } : b)) }, typing && `${i}.${typing}`);
  return (
    <>
      <Text label={W.big} hint={W.bigHint} value={slide.title} most={L.big} onChange={(title) => change({ title }, "title")} />
      <Text label={W.line} value={slide.line} most={L.line} lines={2} onChange={(line) => change({ line }, "line")} />
      <div className="space-y-2">
        {figures.map((figure, i) => (
          <Item key={i} name={W.figure(i + 1)} onRemove={() => change({ figures: figures.filter((_, k) => k !== i) })}>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
              <Text label={W.value} hint={i ? undefined : W.valueHint} value={figure.value} most={L.figure} onChange={(value) => setFigure(i, { value })} />
              <Text label={W.counts} value={figure.label} most={L.label} lines={2} onChange={(label) => setFigure(i, { label })} />
            </div>
            <Text label={W.source} hint={i ? undefined : W.sourceHint} value={figure.source} most={L.source} onChange={(source) => setFigure(i, { source })} />
          </Item>
        ))}
        {figures.length < L.figures ? <Add label={W.addFigure} onClick={() => change({ figures: [...figures, { value: "", label: "" }] })} /> : null}
      </div>
      {chart ? (
        <Item name={W.chart} onRemove={() => change({ chart: undefined })}>
          <Text label={W.chartTitle} value={chart.title} most={L.label} onChange={(title) => setChart({ title }, "title")} />
          {chart.bars.map((bar, i) => (
            <Item key={i} name={W.bar(i + 1)} onRemove={() => setChart({ bars: chart.bars.filter((_, k) => k !== i) })}>
              <div className="grid grid-cols-3 gap-2">
                <Text label={W.barLabel} value={bar.label} most={L.bar} onChange={(label) => setBar(i, { label }, "label")} />
                <Amount label={W.barValue} value={bar.value} onChange={(value) => setBar(i, { value }, "value")} />
                <Text label={W.barDisplay} value={bar.display} most={16} placeholder={String(bar.value)} onChange={(display) => setBar(i, { display: display || undefined }, "display")} />
              </div>
              <Toggle label={W.partial} checked={bar.partial ?? false} onChange={(on) => setBar(i, { partial: on || undefined })} />
            </Item>
          ))}
          {chart.bars.length < L.bars ? <Add label={W.addBar} onClick={() => setChart({ bars: [...chart.bars, { label: "", value: 0 }] })} /> : null}
          <Text label={W.source} hint={W.sourceHint} value={chart.source} most={L.source} onChange={(source) => setChart({ source }, "source")} />
        </Item>
      ) : (
        <Add label={W.addChart} onClick={() => setChart({ bars: [{ label: "", value: 0 }] })} />
      )}
    </>
  );
}

function Points({ slide: { points }, change }: Fields<SlideOf<"words">>) {
  return (
    <div className="space-y-2">
      {points.map((point, i) => (
        <Item key={i} name={W.point(i + 1)} onRemove={() => change({ points: points.filter((_, k) => k !== i) })}>
          <Text hidden label={W.point(i + 1)} value={point} most={L.point} onChange={(text) => change({ points: points.map((p, k) => (k === i ? text : p)) }, `point.${i}`)} />
        </Item>
      ))}
      {points.length < L.points ? <Add label={W.addPoint} onClick={() => change({ points: [...points, ""] })} /> : null}
    </div>
  );
}

function Close({ slide: { ask, more }, change }: Fields<SlideOf<"close">>) {
  const setMore = (part: { title?: string; line?: string }) => {
    const next = { title: "", ...more, ...part };
    change({ more: next.title || next.line ? next : undefined }, `more.${Object.keys(part)[0]}`);
  };
  return (
    <>
      <Text label={W.ask} hint={W.askHint} value={ask} most={L.line} lines={2} onChange={(text) => change({ ask: text }, "ask")} />
      <Text label={W.moreTitle} value={more?.title} most={L.label} onChange={(title) => setMore({ title })} />
      {more ? <Text label={W.moreLine} value={more.line} most={L.line} lines={2} onChange={(line) => setMore({ line })} /> : null}
    </>
  );
}

/** What most slides leave as it is. `alt` is left out for a slide with no pictures. */
function Extras({ slide, change, alt }: Fields<CarouselSlide> & { alt?: string }) {
  const { tone, corner } = slide;
  return (
    <details className="rounded-md border border-neutral-200 px-3 py-2 dark:border-neutral-800">
      <summary className="cursor-pointer text-xs font-medium text-neutral-600 dark:text-neutral-400">{W.extras}</summary>
      <div className="space-y-3 pb-1 pt-3">
        <Choice
          label={W.tone}
          options={[{ id: "usual", name: W.usual }, { id: "light", name: W.light }, { id: "dark", name: W.dark }]}
          value={tone ?? "usual"}
          onChange={(next) => change({ tone: next === "usual" ? undefined : next })}
        />
        <Text label={W.corner} hint={W.cornerHint} value={corner} most={L.corner} disabled={corner === ""} onChange={(text) => change({ corner: text || undefined }, "corner")} />
        <Toggle label={W.cornerNone} checked={corner === ""} onChange={(none) => change({ corner: none ? "" : undefined })} />
        {alt === undefined ? null : <Text label={W.alt} hint={W.altHint} value={slide.alt} most={L.alt} lines={2} placeholder={alt} onChange={(text) => change({ alt: text || undefined }, "alt")} />}
      </div>
    </details>
  );
}

/** Adds one to the list it stands in, and puts the cursor there. Left on the button, the first space somebody types would add another. */
const Add = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <Button
    onClick={({ currentTarget: { parentElement: list } }) => {
      onClick();
      setTimeout(() => [...(list?.querySelectorAll(":scope > fieldset") ?? [])].at(-1)?.querySelector<HTMLElement>("input, textarea")?.focus());
    }}
  >
    <Plus size={14} />
    {label}
  </Button>
);
