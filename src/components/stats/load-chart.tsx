import type { LoadSpike, LoadWeek } from "@/lib/workout-stats";
import { ColumnChart } from "./column-chart";

/** "Load jumped 45% above your 4-week average" */
export function spikeMessage(spike: LoadSpike): string {
  return `Load jumped ${Math.round(spike.increase * 100)}% above your 4-week average`;
}

type Props = {
  weeks: LoadWeek[];
  /** Monday of the current week, highlighted on the axis. */
  currentWeekStart: string;
  /** Shown as a warning line above the chart when set. */
  spike?: LoadSpike | null;
  /** Caption; "your" wording is for the owner, pass another for a trainer's view. */
  title?: string;
};

/**
 * Weekly training load (effort × actual duration, summed per week). A week
 * with no feedback is a gap. Takes data as props so the same chart can show
 * a student's load to their trainer.
 */
export function LoadChart({ weeks, currentWeekStart, spike = null, title }: Props) {
  return (
    <ColumnChart
      weeks={weeks.map((w) => ({ start: w.start, value: w.load, workouts: w.workouts }))}
      currentWeekStart={currentWeekStart}
      title={title ?? "Training load per week"}
      unit="effort × minutes"
      emptyText="Record effort and duration on your done workouts to see your training load here."
      valueLabel="Load"
      warnCurrent={spike !== null}
    >
      {spike && (
        <p
          role="status"
          data-slot="load-spike"
          className="text-destructive bg-destructive/10 rounded-lg px-3 py-2 text-sm font-medium"
        >
          {spikeMessage(spike)}
        </p>
      )}
    </ColumnChart>
  );
}
