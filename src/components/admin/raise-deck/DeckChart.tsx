import { chartGeometry, chartSource } from "@/lib/raise/docs/chartGeometry";
import { deckDir } from "@/lib/raise/docs/language";
import type { DeckTheme } from "@/lib/raise/docs/theme";
import type { MetricBlock } from "@/lib/raise/docs/types";

/**
 * A series block as a line chart: one point a week or a month, labelled axes and a source line
 * under it ("Sign-ups a week, 12 weeks to 23 Nov. Seen by YouGrow."). Inline SVG with real text, so
 * the PDF keeps the labels as text. No hooks. Its geometry is shared with the Google Slides picture
 * (src/lib/raise/docs/chartGeometry.ts). In a right to left deck the axes still run left to right.
 */

export { chartSource };

export function DeckChart({ block, theme, width, height, lang }: { block: MetricBlock; theme: DeckTheme; width: number; height: number; lang?: string }) {
  const g = chartGeometry(block, width, height, { lang });
  const font = { fontFamily: theme.bodyFont, fill: theme.muted } as const;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={chartSource(block, lang)} style={lang && deckDir(lang) === "rtl" ? { display: "block", direction: "ltr" } : { display: "block" }}>
      {g.grid.map((t) => (
        <g key={t.label.text + t.y}>
          <line x1={g.plot.x} x2={g.plot.x + g.plot.w} y1={t.y} y2={t.y} stroke={theme.hairline} strokeWidth={t.base ? 2 : 1} />
          <text x={t.label.x} y={t.label.y} textAnchor="end" fontSize={g.fontSize} {...font}>
            {t.label.text}
          </text>
        </g>
      ))}
      {g.line ? <polyline points={g.line} fill="none" stroke={theme.accentText} strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" /> : null}
      {g.points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r={p.r} fill={theme.accentText} />
      ))}
      {g.labels.map((l, i) => (
        <text key={i} x={l.x} y={l.y} textAnchor={l.anchor} fontSize={g.fontSize} {...font}>
          {l.text}
        </text>
      ))}
      {g.source ? (
        <text x={g.source.x} y={g.source.y} fontSize={g.fontSize} {...font}>
          {g.source.text}
        </text>
      ) : null}
    </svg>
  );
}
