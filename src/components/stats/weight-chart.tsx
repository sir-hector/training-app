import Link from "next/link";
import type { Point } from "@/lib/checkin-stats";
import { LINE_SPACE, dateTicks, dayLabel, linePath, makeScale, round } from "./line-path";

const PLOT_HEIGHT = 160;
const AXIS_HEIGHT = 22;

type Props = {
  /** Daily weight entries, oldest first. */
  points: Point[];
  /** 7-day rolling average, one per point. */
  average: Point[];
  /** The period shown, inclusive. */
  range: { from: string; to: string };
  weeks: number;
  /** Whose chart: the owner gets a "record a check-in" nudge, a trainer doesn't. */
  owner?: boolean;
};

/** Y ticks: whole kilograms around the data, at most ~5 of them. */
function ticksFor(min: number, max: number): number[] {
  const lo = Math.floor(min) - 1;
  const hi = Math.ceil(max) + 1;
  const step = Math.max(1, Math.ceil((hi - lo) / 4));
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < hi) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

/**
 * Body weight over the period: one dot per check-in that recorded it, with
 * a 7-day rolling average line. Server-rendered inline SVG; the numbers are
 * also in a table underneath for screen readers and anyone who prefers it.
 */
export function WeightChart({ points, average, range, weeks, owner = true }: Props) {
  const title = "Body weight";
  if (points.length === 0) {
    return (
      <section aria-labelledby="weight-chart" className="flex flex-col gap-2">
        <h2
          id="weight-chart"
          className="font-heading text-base font-semibold tracking-tight sm:text-lg"
        >
          {title}
        </h2>
        <p className="text-muted-foreground text-sm">
          No weight recorded in the last {weeks} weeks.
          {owner && (
            <>
              {" "}
              <Link href="/app" className="hover:text-foreground underline underline-offset-4">
                Record a check-in
              </Link>{" "}
              to start a trend.
            </>
          )}
        </p>
      </section>
    );
  }

  const values = points.map((p) => p.value);
  const ticks = ticksFor(Math.min(...values), Math.max(...values));
  const scale = makeScale(range, { min: ticks[0], max: ticks[ticks.length - 1] }, PLOT_HEIGHT);
  const xy = (p: Point) => ({ x: scale.x(p.date), y: scale.y(p.value) });
  const latest = points[points.length - 1];
  const latestAvg = average[average.length - 1];
  const avgByDate = new Map(average.map((p) => [p.date, p.value]));
  const xTicks = dateTicks(range, 5);

  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <figcaption className="font-heading text-base font-semibold tracking-tight sm:text-lg">
          {title}
        </figcaption>
        <ul className="text-muted-foreground flex gap-3 text-xs sm:text-sm" aria-label="Legend">
          <li className="flex items-center gap-1.5">
            <span className="bg-brand size-2.5 rounded-full" aria-hidden />
            Daily
          </li>
          <li className="flex items-center gap-1.5">
            <span className="bg-foreground/60 h-0.5 w-3.5 rounded-full" aria-hidden />
            7-day average
          </li>
        </ul>
      </div>

      <div className="flex gap-1.5">
        {/* Y axis: HTML so the labels never scale with the SVG. */}
        <div
          className="text-muted-foreground relative w-7 shrink-0 text-right text-[0.7rem] tabular-nums"
          style={{ height: PLOT_HEIGHT }}
          aria-hidden
        >
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: scale.y(t) }}>
              {t}
            </span>
          ))}
        </div>

        <svg
          width="100%"
          height={PLOT_HEIGHT + AXIS_HEIGHT}
          className="min-w-0 flex-1 overflow-visible"
          role="img"
          aria-label={`Body weight over the last ${weeks} weeks: ${points.length} ${points.length === 1 ? "entry" : "entries"}, latest ${latest.value} kg on ${dayLabel(latest.date)}, 7-day average ${round(latestAvg.value)} kg. The table below lists each day.`}
        >
          {ticks.map((t) => (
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
          {/* Lines live in a stretched coordinate space; dots are placed with percentages so they stay round. */}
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
              className="stroke-brand/40"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={linePath(average.map(xy))}
              fill="none"
              className="stroke-foreground/60"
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
              r={3}
              className="fill-brand"
            >
              <title>{`${dayLabel(p.date)}: ${p.value} kg`}</title>
            </circle>
          ))}
          {xTicks.map((iso, i) => (
            <text
              key={iso}
              x={`${(scale.x(iso) / LINE_SPACE) * 100}%`}
              y={PLOT_HEIGHT + 14}
              textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
              className="fill-muted-foreground text-[0.7rem] tabular-nums"
            >
              {dayLabel(iso)}
            </text>
          ))}
        </svg>
      </div>

      <details className="text-sm">
        <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer select-none">
          Show as table
        </summary>
        <table className="mt-2 w-full text-left tabular-nums" aria-label="Body weight by day">
          <thead className="text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-1.5 font-medium">
                Day
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Weight (kg)
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                7-day average
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date} className="border-b last:border-0">
                <th scope="row" className="py-1.5 font-normal">
                  {dayLabel(p.date)}
                </th>
                <td className="py-1.5 text-right">{p.value}</td>
                <td className="py-1.5 text-right">{round(avgByDate.get(p.date) ?? p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
