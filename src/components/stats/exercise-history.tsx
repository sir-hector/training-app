import { ChevronRight } from "lucide-react";
import { format, parseISO } from "date-fns";
import { formatKg, formatSet, type ExerciseHistory, type RecordKind } from "@/lib/exercise-history";
import { cn } from "@/lib/utils";
import { ExerciseChart, type ExercisePoint } from "./exercise-chart";
import { PrBadge } from "@/components/workout-structure/pr-badge";

const RECORD_LABELS: Record<RecordKind, string> = {
  e1rm: "est. 1RM",
  weight: "heaviest weight",
  reps: "most reps",
};

const dateLabel = (iso: string) => format(parseISO(iso), "d MMM yyyy");

/** The headline number for an exercise: best est. 1RM, else heaviest, else reps. */
function best(h: ExerciseHistory): string {
  if (h.bestE1rm !== null) return `est. 1RM ${formatKg(h.bestE1rm)}`;
  if (h.heaviestKg !== null) return `Heaviest ${formatKg(h.heaviestKg)}`;
  return `Best ${h.bodyweightReps} reps`;
}

/** Best est. 1RM per session, or (bodyweight only) most reps per session. */
function chartOf(h: ExerciseHistory): { points: ExercisePoint[]; unit: string; what: string } {
  if (h.bestE1rm !== null) {
    return {
      unit: "kg",
      what: "Best est. 1RM per session",
      points: h.sessions.flatMap((s) =>
        s.e1rm === null
          ? []
          : [{ date: s.date, value: s.e1rm, record: s.records.includes("e1rm") }],
      ),
    };
  }
  if (h.heaviestKg !== null) {
    return {
      unit: "kg",
      what: "Heaviest weight per session",
      points: h.sessions.flatMap((s) =>
        s.heaviestKg === null
          ? []
          : [{ date: s.date, value: s.heaviestKg, record: s.records.includes("weight") }],
      ),
    };
  }
  return {
    unit: "reps",
    what: "Most reps per session",
    points: h.sessions.flatMap((s) =>
      s.bodyweightReps === null
        ? []
        : [{ date: s.date, value: s.bodyweightReps, record: s.records.includes("reps") }],
    ),
  };
}

/**
 * The Stats page's "Exercises" section: every strength exercise ticked done,
 * most recent first, each opening its history (a chart and a table of
 * sessions with personal records marked). Native disclosure, so it works
 * without JavaScript and reads the same for the owner and their trainer.
 */
export function ExerciseHistorySection({
  histories,
  trainer,
}: {
  histories: readonly ExerciseHistory[];
  trainer: boolean;
}) {
  return (
    <section
      aria-labelledby="exercises"
      className="bg-card flex flex-col gap-3 rounded-xl border p-3 sm:p-5"
    >
      <div className="flex flex-col gap-0.5">
        <h2
          id="exercises"
          className="font-heading text-base font-semibold tracking-tight sm:text-lg"
        >
          Exercises
        </h2>
        <p className="text-muted-foreground text-xs sm:text-sm">
          Strength exercises {trainer ? "they've" : "you've"} ticked done, with personal records.
          Est. 1RM uses the Epley formula on sets of 1–12 reps.
        </p>
      </div>
      {histories.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No exercises yet.{" "}
          {trainer
            ? "They show up here once your student ticks off a strength workout."
            : "Tick off the exercises of a strength workout to start a history."}
        </p>
      ) : (
        <ul className="-mx-3 flex flex-col divide-y border-y sm:-mx-5" data-slot="exercise-list">
          {histories.map((h, i) => (
            <li key={h.key}>
              <ExerciseItem history={h} id={`exercise-${i}`} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ExerciseItem({ history: h, id }: { history: ExerciseHistory; id: string }) {
  const chart = chartOf(h);
  const records = h.sessions.filter((s) => s.records.length > 0).length;
  const newestFirst = [...h.sessions].reverse();
  const latest = chart.points[chart.points.length - 1];

  return (
    <details className="group/exercise" data-slot="exercise">
      <summary
        className={cn(
          "hover:bg-muted/50 flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 select-none sm:px-5",
          "focus-visible:ring-ring/60 outline-none focus-visible:ring-2 focus-visible:ring-inset",
          "[&::-webkit-details-marker]:hidden",
        )}
      >
        <ChevronRight
          className="text-muted-foreground size-4 shrink-0 transition-transform group-open/exercise:rotate-90"
          aria-hidden
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium" id={`${id}-name`}>
            {h.name}
          </span>
          <span className="text-muted-foreground text-xs">
            Last {dateLabel(h.lastDate)} · {h.sessions.length} session
            {h.sessions.length === 1 ? "" : "s"}
            {records > 0 && ` · ${records} PR${records === 1 ? "" : "s"}`}
          </span>
        </span>
        <span className="shrink-0 text-right text-sm font-semibold tabular-nums">{best(h)}</span>
      </summary>

      <div className="grid gap-4 px-3 pt-1 pb-4 sm:px-5 md:grid-cols-2 md:items-start md:gap-6">
        <div className="flex flex-col gap-3">
          <p className="text-muted-foreground text-xs">{chart.what}</p>
          <ExerciseChart
            points={chart.points}
            unit={chart.unit}
            label={`${chart.what} for ${h.name}: ${chart.points.length} session${chart.points.length === 1 ? "" : "s"}${latest ? `, latest ${latest.value} ${chart.unit} on ${dateLabel(latest.date)}` : ""}. The table below lists each session.`}
          />
        </div>
        <table
          className="w-full text-left text-xs tabular-nums sm:text-sm"
          aria-labelledby={`${id}-name`}
        >
          <thead className="text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-1.5 pr-2 font-medium">
                Date
              </th>
              <th scope="col" className="py-1.5 pr-2 font-medium">
                Best set
              </th>
              <th scope="col" className="py-1.5 pr-2 text-right font-medium">
                est. 1RM
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                <span className="sr-only">Personal record</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {newestFirst.map((s) => (
              <tr key={s.workoutId} className="border-b last:border-0" data-slot="exercise-session">
                <th scope="row" className="py-1.5 pr-2 font-normal whitespace-nowrap">
                  {dateLabel(s.date)}
                </th>
                <td className="py-1.5 pr-2 whitespace-nowrap">{formatSet(s.bestSet)}</td>
                <td className="py-1.5 pr-2 text-right whitespace-nowrap">
                  {s.e1rm === null ? "–" : formatKg(s.e1rm)}
                </td>
                <td className="py-1.5 text-right">
                  {s.records.length > 0 && (
                    <PrBadge
                      label={`Personal record: ${s.records.map((r) => RECORD_LABELS[r]).join(", ")}`}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
