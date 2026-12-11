import { TrendingDown, TrendingUp, Minus, type LucideIcon } from "lucide-react";
import { SCALE_LABELS, SCALE_META, type CheckinScaleKey } from "@/lib/checkin-form";
import type { Point, Trend } from "@/lib/checkin-stats";
import { LINE_SPACE, dateTicks, dayLabel, linePath, makeScale, round } from "./line-path";

const PLOT_HEIGHT = 72;
const AXIS_HEIGHT = 18;

type Props = {
  scale: CheckinScaleKey;
  /** Daily 1–5 entries, oldest first. */
  points: Point[];
  trend: Trend;
  /** The period shown, inclusive. */
  range: { from: string; to: string };
  weeks: number;
};

const TREND: Record<NonNullable<Trend["direction"]>, { text: string; icon: LucideIcon }> = {
  up: { text: "Trending up", icon: TrendingUp },
  down: { text: "Trending down", icon: TrendingDown },
  flat: { text: "Steady", icon: Minus },
};

/** Sentence for the summary and the trend line: the direction plus both window means. */
function trendText(trend: Trend): string {
  if (trend.direction === null) return "Not enough data for a trend yet";
  const base = TREND[trend.direction].text;
  return `${base}: ${round(trend.recent!)} this week vs ${round(trend.previous!)} the week before`;
}

/**
 * One readiness scale (sleep, energy or soreness) over the period as a small
 * line, with the last-7-days-vs-previous-7 trend spelled out. The chart is
 * inline SVG; the values are also in a table underneath.
 */
export function ReadinessChart({ scale: key, points, trend, range, weeks }: Props) {
  const meta = SCALE_META[key];
  const labels = SCALE_LABELS[key];
  const titleId = `readiness-${key}`;

  if (points.length === 0) {
    return (
      <section aria-labelledby={titleId} className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-medium">
          {meta.label}
        </h3>
        <p className="text-muted-foreground text-xs sm:text-sm">
          Nothing recorded in the last {weeks} weeks.
        </p>
      </section>
    );
  }

  const scale = makeScale(range, { min: 1, max: 5 }, PLOT_HEIGHT);
  const xy = (p: Point) => ({ x: scale.x(p.date), y: scale.y(p.value) });
  const mean = round(points.reduce((s, p) => s + p.value, 0) / points.length);
  const direction = trend.direction;
  const Icon = direction ? TREND[direction].icon : null;
  const xTicks = dateTicks(range, 3);

  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span id={titleId} className="text-sm font-medium">
          {meta.label}
        </span>
        <span className="text-muted-foreground text-xs tabular-nums">avg {mean} / 5</span>
      </figcaption>

      <svg
        width="100%"
        height={PLOT_HEIGHT + AXIS_HEIGHT}
        className="overflow-visible"
        role="img"
        aria-label={`${meta.label} over the last ${weeks} weeks: ${points.length} ${points.length === 1 ? "entry" : "entries"}, average ${mean} of 5 (1 is ${meta.low}, 5 is ${meta.high}). ${trendText(trend)}. The table below lists each day.`}
      >
        {[1, 3, 5].map((t) => (
          <line
            key={t}
            x1="0"
            x2="100%"
            y1={scale.y(t) - 0.5}
            y2={scale.y(t) - 0.5}
            className="stroke-border"
            strokeWidth={1}
            shapeRendering="crispEdges"
          />
        ))}
        <svg
          x={0}
          y={0}
          width="100%"
          height={PLOT_HEIGHT}
          viewBox={`0 0 ${LINE_SPACE} ${PLOT_HEIGHT}`}
          preserveAspectRatio="none"
          overflow="visible"
        >
          <path
            d={linePath(points.map(xy))}
            fill="none"
            className="stroke-brand"
            strokeWidth={2}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {points.map((p) => (
          <circle
            key={p.date}
            cx={`${(scale.x(p.date) / LINE_SPACE) * 100}%`}
            cy={scale.y(p.value)}
            r={2.5}
            className="fill-brand"
          >
            <title>{`${dayLabel(p.date)}: ${labels[p.value - 1]} (${p.value})`}</title>
          </circle>
        ))}
        {xTicks.map((iso, i) => (
          <text
            key={iso}
            x={`${(scale.x(iso) / LINE_SPACE) * 100}%`}
            y={PLOT_HEIGHT + 12}
            textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
            className="fill-muted-foreground text-[0.65rem] tabular-nums"
          >
            {dayLabel(iso)}
          </text>
        ))}
      </svg>

      <p
        data-slot="trend"
        data-direction={direction ?? "none"}
        className="text-muted-foreground flex items-start gap-1.5 text-xs sm:text-sm"
      >
        {Icon && <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
        {trendText(trend)}
      </p>

      <details className="text-sm">
        <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer text-xs select-none">
          Show as table
        </summary>
        <table className="mt-2 w-full text-left tabular-nums" aria-label={`${meta.label} by day`}>
          <thead className="text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-1 font-medium">
                Day
              </th>
              <th scope="col" className="py-1 text-right font-medium">
                {meta.label}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date} className="border-b last:border-0">
                <th scope="row" className="py-1 font-normal">
                  {dayLabel(p.date)}
                </th>
                <td className="py-1 text-right">
                  {labels[p.value - 1]} ({p.value})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
