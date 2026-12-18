import { LINE_SPACE, dateTicks, dayLabel, linePath, makeScale } from "./line-path";

const PLOT_HEIGHT = 96;
const AXIS_HEIGHT = 18;
const STEPS = [1, 2, 2.5, 5, 10, 20, 25, 50, 100];

export type ExercisePoint = { date: string; value: number; record: boolean };

/** About four round ticks around the data, never below 0. */
function ticksFor(min: number, max: number): number[] {
  const span = Math.max(max - min, 1);
  const step = STEPS.find((s) => span / s <= 4) ?? 100;
  const lo = Math.max(0, Math.floor(min / step) * step - (min === max ? step : 0));
  const hi = Math.ceil(max / step) * step + (min === max ? step : 0);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
  return ticks;
}

/** Pad a single-day range so a lone point sits in the middle. */
function rangeOf(points: readonly ExercisePoint[]): { from: string; to: string } {
  const from = points[0].date;
  const to = points[points.length - 1].date;
  if (from !== to) return { from, to };
  const pad = (iso: string, days: number) =>
    new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return { from: pad(from, -1), to: pad(to, 1) };
}

/**
 * One exercise over time: a dot per session, joined by a line, records
 * ringed. Server-rendered inline SVG in the stretched space of the other
 * line charts; the session table next to it carries the same numbers.
 */
export function ExerciseChart({
  points,
  unit,
  label,
}: {
  /** Oldest first. */
  points: readonly ExercisePoint[];
  /** "kg" or "reps", after values in tooltips. */
  unit: string;
  /** What the chart shows, for screen readers. */
  label: string;
}) {
  if (points.length === 0) return null;
  const values = points.map((p) => p.value);
  const ticks = ticksFor(Math.min(...values), Math.max(...values));
  const range = rangeOf(points);
  const scale = makeScale(range, { min: ticks[0], max: ticks[ticks.length - 1] }, PLOT_HEIGHT);
  const xy = (p: ExercisePoint) => ({ x: scale.x(p.date), y: scale.y(p.value) });
  const xTicks = points.length === 1 ? [points[0].date] : dateTicks(range, 3);
  const pct = (iso: string) => `${(scale.x(iso) / LINE_SPACE) * 100}%`;

  return (
    <div className="flex gap-1.5">
      <div
        className="text-muted-foreground relative w-8 shrink-0 text-right text-[0.7rem] tabular-nums"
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
        aria-label={label}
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
            className="stroke-brand/50"
            strokeWidth={1.5}
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {points.map((p, i) => (
          <g key={`${p.date}-${i}`}>
            {p.record && (
              <circle
                cx={pct(p.date)}
                cy={scale.y(p.value)}
                r={6}
                fill="none"
                className="stroke-brand"
                strokeWidth={1.5}
              />
            )}
            <circle cx={pct(p.date)} cy={scale.y(p.value)} r={3} className="fill-brand">
              <title>{`${dayLabel(p.date)}: ${p.value} ${unit}${p.record ? " (PR)" : ""}`}</title>
            </circle>
          </g>
        ))}
        {xTicks.map((iso, i) => (
          <text
            key={iso}
            x={pct(iso)}
            y={PLOT_HEIGHT + 14}
            textAnchor={
              xTicks.length === 1
                ? "middle"
                : i === 0
                  ? "start"
                  : i === xTicks.length - 1
                    ? "end"
                    : "middle"
            }
            className="fill-muted-foreground text-[0.7rem] tabular-nums"
          >
            {dayLabel(iso)}
          </text>
        ))}
      </svg>
    </div>
  );
}
