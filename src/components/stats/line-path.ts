/**
 * Helpers shared by the inline-SVG line charts. The plot area is drawn in a
 * fixed coordinate space (`LINE_SPACE` wide) that the SVG stretches to the
 * available width with `preserveAspectRatio="none"`, so the same path works
 * at 375px and on a desktop. Strokes use `vector-effect: non-scaling-stroke`
 * so the stretch doesn't fatten them.
 */

/** Width of the virtual plot space; heights are real pixels. */
export const LINE_SPACE = 1000;

export type Scale = {
  /** 0–LINE_SPACE for an ISO date, linear by calendar day. */
  x: (iso: string) => number;
  /** Pixel y for a value: top of the plot is the maximum. */
  y: (value: number) => number;
};

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function dayNumber(iso: string): number {
  const m = iso.match(ISO_DATE);
  if (!m) throw new RangeError(`expected a "YYYY-MM-DD" date, got ${JSON.stringify(iso)}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

/**
 * Scales for a date range on the x axis and a value range on the y axis.
 * A single-day range or a flat value range still maps without dividing by 0.
 */
export function makeScale(
  range: { from: string; to: string },
  values: { min: number; max: number },
  height: number,
): Scale {
  const x0 = dayNumber(range.from);
  const days = Math.max(1, dayNumber(range.to) - x0);
  const span = values.max - values.min || 1;
  return {
    x: (iso) => ((dayNumber(iso) - x0) / days) * LINE_SPACE,
    y: (value) => height - ((value - values.min) / span) * height,
  };
}

/** An "M x,y L x,y …" path through the points, in order; empty for none. */
export function linePath(points: readonly { x: number; y: number }[]): string {
  return points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
}

/** Round `value` to `digits` decimals, without "-0" or float noise. */
export function round(value: number, digits = 1): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f || 0;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "19 Oct": short, timezone-free day label. */
export function dayLabel(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

/** Evenly spaced ISO dates from `from` to `to` for an x axis, `count` of them. */
export function dateTicks(range: { from: string; to: string }, count: number): string[] {
  const start = dayNumber(range.from);
  const days = dayNumber(range.to) - start;
  const ticks: string[] = [];
  for (let i = 0; i < count; i++) {
    const day = Math.round(start + (days * i) / Math.max(1, count - 1));
    ticks.push(new Date(day * 86_400_000).toISOString().slice(0, 10));
  }
  return ticks;
}
