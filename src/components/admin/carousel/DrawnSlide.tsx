"use client";

import { memo, useId } from "react";
import type { Tone } from "@/lib/carousel/look";
import type { SlideView, ViewMark } from "@/lib/carousel/view";
import { brandAssetFileUrl } from "@/lib/content/brandKit";

export type Logos = Partial<Record<Tone, string>>;

/**
 * A slide drawn in the browser from the very marks the server paints, in the same order and to the
 * same numbers (draw/paint.ts), so what somebody sees as they write is what they download.
 * DrawnSlide.test.ts paints both and compares them. Without a `label` it is only there to be seen.
 */
export const DrawnSlide = memo(function DrawnSlide({
  view: { width, height, ground, dots, marks },
  logos,
  label,
  className = "",
  pictureUrl = brandAssetFileUrl,
}: {
  view: SlideView;
  logos: Logos;
  label?: string;
  className?: string;
  /** Where one of the brand's pictures is, by its id. */
  pictureUrl?: (id: string) => string;
}) {
  // Each slide on the page has names of its own for what it refers to.
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const whole = { width, height };
  const shadow = `${id}shadow`;

  /** What lies under everything else: a glow, or the shadow of a picture. */
  const light = (mark: ViewMark, i: number) => {
    if (mark.kind === "glow") {
      const glow = `${id}glow${i}`;
      return (
        <g key={glow}>
          <radialGradient id={glow}>
            <stop offset="0" stopColor={mark.color} stopOpacity={mark.opacity} />
            <stop offset=".62" stopColor={mark.color} stopOpacity="0" />
          </radialGradient>
          <circle cx={mark.x} cy={mark.y} r={mark.radius} fill={`url(#${glow})`} />
        </g>
      );
    }
    if (mark.kind !== "picture" || !mark.shadow) return null;
    return <rect key={i} x={mark.x} y={mark.y + 40} width={mark.width} height={mark.height} rx={mark.radius} fillOpacity={mark.shadow} filter={`url(#${shadow})`} />;
  };

  const painted = (mark: ViewMark, i: number) => {
    switch (mark.kind) {
      case "glow":
        return null;
      case "box":
        return <rect key={i} x={mark.x} y={mark.y} width={mark.width} height={mark.height} rx={mark.radius} fill={mark.fill} stroke={mark.line?.color} strokeWidth={mark.line?.width} />;
      case "words":
        return mark.shapes.map(({ color, d }, k) => <path key={`${i}.${k}`} fill={color} d={d} />);
      case "bar":
        return <Bar key={i} id={`${id}bar${i}`} bar={mark} />;
      case "ring":
        return <Ring key={i} id={`${id}ring${i}`} ring={mark} whole={whole} />;
      case "picture": {
        const src = "logo" in mark.image ? logos[mark.image.logo] : pictureUrl(mark.image.picture);
        return src ? <Picture key={i} id={`${id}picture${i}`} picture={mark} src={src} /> : null;
      }
    }
  };

  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${width} ${height}`} className={className} {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}>
      <filter id={shadow} filterUnits="userSpaceOnUse" x={-120} y={-120} width={width + 240} height={height + 240}>
        <feGaussianBlur stdDeviation="36" />
      </filter>
      <rect {...whole} fill={ground} />
      {marks.map(light)}
      {dots ? (
        <>
          <pattern id={`${id}dots`} width="36" height="36" patternUnits="userSpaceOnUse">
            <circle cx="18" cy="18" r="1.2" fill={dots.color} fillOpacity={dots.opacity} />
          </pattern>
          <rect {...whole} fill={`url(#${id}dots)`} />
        </>
      ) : null}
      {marks.map(painted)}
    </svg>
  );
});

type MarkOf<K extends ViewMark["kind"]> = Extract<ViewMark, { kind: K }>;

/** Round at the top, with stripes when it's still being counted. */
function Bar({ id, bar: { x, y, width, height, fill, stripe } }: { id: string; bar: MarkOf<"bar"> }) {
  const r = Math.min(6, height, width / 2);
  const shape = `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y + height}Z`;
  if (!stripe) return <path fill={fill} d={shape} />;
  return (
    <>
      <pattern id={id} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="12" height="12" fill={fill} />
        <rect width="6" height="12" fill={stripe} />
      </pattern>
      <path fill={`url(#${id})`} d={shape} />
    </>
  );
}

/** The line round the part to look at, and a glow that only spreads outwards. */
function Ring({ id, ring: { x, y, width, height, color }, whole }: { id: string; ring: MarkOf<"ring">; whole: { width: number; height: number } }) {
  const grown = (by: number) => ({ x: x - by, y: y - by, width: width + 2 * by, height: height + 2 * by });
  const line = { ...grown(0), rx: 13 };
  return (
    <>
      <mask id={`${id}outside`} maskUnits="userSpaceOnUse" x="0" y="0" {...whole}>
        <rect {...whole} fill="#fff" />
        <rect {...line} fill="#000" />
      </mask>
      <filter id={`${id}blur`} filterUnits="userSpaceOnUse" {...grown(64)}>
        <feGaussianBlur stdDeviation="15" />
      </filter>
      <g mask={`url(#${id}outside)`}>
        <rect {...line} fill="none" stroke={color} strokeWidth="26" strokeOpacity=".85" filter={`url(#${id}blur)`} />
        <rect {...grown(6)} rx="18" fill={color} fillOpacity=".2" />
      </g>
      <rect {...line} fill="none" stroke={color} strokeWidth="4" />
    </>
  );
}

/** The part of a picture that shows, with round corners, square where it runs off the slide. */
function Picture({ id, picture: { image, cut, x, y, width, height, radius, fade, covers = [], runsOff }, src }: { id: string; picture: MarkOf<"picture">; src: string }) {
  const part = cut ?? { left: 0, top: 0, width: image.width, height: image.height };
  const place = { x, y, width, height };
  return (
    <>
      {fade ? (
        <linearGradient id={`${id}fade`} x1="0" y1="0" x2="0" y2="1">
          <stop offset=".1" stopColor="#fff" />
          <stop offset=".95" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      ) : null}
      <mask id={id} maskUnits="userSpaceOnUse" {...place}>
        <rect x={x} y={y} width={width + (runsOff?.right ? radius : 0)} height={height + (runsOff?.bottom ? radius : 0)} rx={radius} fill={fade ? `url(#${id}fade)` : "#fff"} />
      </mask>
      <g mask={`url(#${id})`}>
        <svg {...place} viewBox={`${part.left} ${part.top} ${part.width} ${part.height}`} preserveAspectRatio="none">
          <image href={src} width={image.width} height={image.height} preserveAspectRatio="none" />
        </svg>
        {covers.map(({ color, ...cover }, i) => (
          <rect key={i} {...cover} rx="3" fill={color} />
        ))}
      </g>
    </>
  );
}
