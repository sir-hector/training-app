import type { ReactNode } from "react";
import { weekLabel } from "./weekly-chart";

const PLOT_HEIGHT = 160;
const AXIS_HEIGHT = 34;
const BAR_WIDTH = 16;
const RADIUS = 4;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthOf(iso: string): number {
  return Number(iso.slice(5, 7)) - 1;
}

function dayOf(iso: string): number {
  return Number(iso.slice(8, 10));
}

/** Ticks from 0 to a clean maximum, at most ~5 of them. */
function ticksFor(max: number): number[] {
  if (max <= 0) return [0, 100, 200];
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? magnitude * 10;
  const top = step * Math.ceil(max / step);
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return ticks;
}

/** A column with a rounded top and a square base, in a BAR_WIDTH-wide slot. */
function columnPath(height: number): string {
  const top = PLOT_HEIGHT - height;
  const r = Math.min(RADIUS, height, BAR_WIDTH / 2);
  return [
    `M0,${PLOT_HEIGHT}`,
    `V${top + r}`,
    `Q0,${top} ${r},${top}`,
    `H${BAR_WIDTH - r}`,
    `Q${BAR_WIDTH},${top} ${BAR_WIDTH},${top + r}`,
    `V${PLOT_HEIGHT}`,
    "Z",
  ].join(" ");
}

/** One Monday-start week of a column chart; `value` null is a gap, not a zero. */
export type ColumnWeek = {
  /** Monday, "YYYY-MM-DD". */
  start: string;
  value: number | null;
  /** Done workouts that contributed to `value`. */
  workouts: number;
};

type Props = {
  weeks: ColumnWeek[];
  /** Monday of the current week, highlighted on the axis. */
  currentWeekStart: string;
  title: string;
  /** What the values are, beside the title, e.g. "effort × minutes". */
  unit: string;
  /** Shown above the chart when no week has a value. */
  emptyText: string;
  /** Column label in the table, e.g. "Load". */
  valueLabel: string;
  /** How a value reads in the table and tooltips. */
  format?: (value: number) => string;
  /** Turn the current week's column red (a warning about it is shown above). */
  warnCurrent?: boolean;
  /** Rendered between the caption and the chart, e.g. a warning line. */
  children?: ReactNode;
};

/**
 * Weekly totals as server-rendered inline SVG columns, cloned from
 * `WeeklyChart`, with a "Show as table" fallback. A week without a value is
 * a gap: no column, "–" in the table.
 */
export function ColumnChart({
  weeks,
  currentWeekStart,
  title,
  unit,
  emptyText,
  valueLabel,
  format = String,
  warnCurrent = false,
  children,
}: Props) {
  const values = weeks.map((w) => w.value).filter((v): v is number => v !== null);
  const ticks = ticksFor(Math.max(0, ...values));
  const yMax = ticks[ticks.length - 1];
  const y = (v: number) => PLOT_HEIGHT - (v / yMax) * PLOT_HEIGHT;
  const slot = 100 / weeks.length;
  const total = values.reduce((n, v) => n + v, 0);
  const weeksWithValue = values.length;

  return (
    <figure className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <figcaption className="font-heading text-base font-semibold tracking-tight sm:text-lg">
          {title}
        </figcaption>
        <p className="text-muted-foreground text-xs sm:text-sm">{unit}</p>
      </div>

      {children}

      {weeksWithValue === 0 && <p className="text-muted-foreground text-sm">{emptyText}</p>}

      <div className="flex gap-1.5">
        <div
          className="text-muted-foreground relative w-8 shrink-0 text-right text-[0.7rem] tabular-nums"
          style={{ height: PLOT_HEIGHT }}
          aria-hidden
        >
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: y(t) }}>
              {t}
            </span>
          ))}
        </div>

        <svg
          width="100%"
          height={PLOT_HEIGHT + AXIS_HEIGHT}
          className="min-w-0 flex-1 overflow-visible"
          role="img"
          aria-label={`${title} for the last ${weeks.length} weeks: ${format(total)} in total over ${weeksWithValue} week${weeksWithValue === 1 ? "" : "s"} with feedback. The table below lists each week.`}
        >
          {ticks.map((t) => (
            <line
              key={t}
              x1="0"
              x2="100%"
              y1={y(t) - 0.5}
              y2={y(t) - 0.5}
              className={t === 0 ? "stroke-muted-foreground/40" : "stroke-border"}
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
          ))}

          {weeks.map((w, i) => {
            const isCurrent = w.start === currentWeekStart;
            const newMonth = i === 0 || monthOf(w.start) !== monthOf(weeks[i - 1].start);
            const center = `${(i + 0.5) * slot}%`;
            return (
              <g key={w.start}>
                <svg
                  x={`${i * slot}%`}
                  y={0}
                  width={`${slot}%`}
                  height={PLOT_HEIGHT}
                  viewBox={`0 0 ${BAR_WIDTH} ${PLOT_HEIGHT}`}
                  preserveAspectRatio="xMidYMax meet"
                  overflow="visible"
                >
                  {w.value !== null && w.value > 0 && (
                    <path
                      d={columnPath(PLOT_HEIGHT - y(w.value))}
                      className={isCurrent && warnCurrent ? "fill-destructive" : "fill-brand"}
                    />
                  )}
                </svg>
                <text
                  x={center}
                  y={PLOT_HEIGHT + 14}
                  textAnchor="middle"
                  className={
                    isCurrent
                      ? "fill-foreground text-[0.7rem] font-semibold tabular-nums"
                      : "fill-muted-foreground text-[0.7rem] tabular-nums"
                  }
                >
                  {dayOf(w.start)}
                </text>
                {newMonth && (
                  <text
                    x={center}
                    y={PLOT_HEIGHT + 28}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[0.65rem] font-medium"
                  >
                    {MONTHS[monthOf(w.start)]}
                  </text>
                )}
                <rect
                  x={`${i * slot}%`}
                  y={0}
                  width={`${slot}%`}
                  height={PLOT_HEIGHT}
                  fill="transparent"
                >
                  <title>
                    {w.value === null
                      ? `Week of ${weekLabel(w.start)}: no feedback`
                      : `Week of ${weekLabel(w.start)}: ${valueLabel.toLowerCase()} ${format(w.value)} from ${w.workouts} workout${w.workouts === 1 ? "" : "s"}`}
                  </title>
                </rect>
              </g>
            );
          })}
        </svg>
      </div>

      <details className="text-sm">
        <summary className="text-muted-foreground hover:text-foreground w-fit cursor-pointer select-none">
          Show as table
        </summary>
        <table className="mt-2 w-full text-left tabular-nums" aria-label={title}>
          <thead className="text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-1.5 font-medium">
                Week of
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Workouts with feedback
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                {valueLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.start} className="border-b last:border-0">
                <th scope="row" className="py-1.5 font-normal">
                  {weekLabel(w.start)}
                  {w.start === currentWeekStart && (
                    <span className="text-muted-foreground"> (this week)</span>
                  )}
                </th>
                <td className="py-1.5 text-right">{w.workouts}</td>
                <td className="py-1.5 text-right">{w.value === null ? "–" : format(w.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
