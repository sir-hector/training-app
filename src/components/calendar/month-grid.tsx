import type { DailyCheckin, Workout } from "@/db/schema";
import { WEEKDAYS, type MonthGrid as MonthGridData } from "@/lib/calendar-grid";
import type { ReadinessCheckin } from "@/lib/checkins-repo";
import { DayCell } from "./day-cell";

type Props = {
  grid: MonthGridData;
  /** ISO date of "today", e.g. "2026-10-21". */
  todayIso: string;
  /** Workouts covering the whole grid range (incl. padding days). */
  workouts: Workout[];
  /** Daily check-ins covering the same range (weight-free for a trainer's view). */
  checkins: (DailyCheckin | ReadinessCheckin)[];
};

export function MonthGrid({ grid, todayIso, workouts, checkins }: Props) {
  const byDay = new Map<string, Workout[]>();
  for (const w of workouts) {
    const list = byDay.get(w.date);
    if (list) list.push(w);
    else byDay.set(w.date, [w]);
  }
  const checkinByDay = new Map(checkins.map((c) => [c.date, c]));

  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-7 gap-1" aria-hidden>
        {WEEKDAYS.map((d) => (
          <div
            key={d}
            className="text-muted-foreground py-1 text-center text-[0.7rem] font-medium tracking-wide uppercase"
          >
            {d}
          </div>
        ))}
      </div>
      <div
        role="grid"
        aria-label={`${grid.year}-${String(grid.month).padStart(2, "0")}`}
        className="grid grid-cols-7 gap-1"
      >
        {grid.weeks.flat().map((day) => (
          <DayCell
            key={day.iso}
            day={day}
            isToday={day.iso === todayIso}
            todayIso={todayIso}
            workouts={byDay.get(day.iso) ?? []}
            checkin={checkinByDay.get(day.iso)}
          />
        ))}
      </div>
    </div>
  );
}
