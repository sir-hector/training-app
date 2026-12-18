import type { ReactNode } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { Activity, CalendarX, Flag, TrendingDown, type LucideIcon } from "lucide-react";
import { displayName } from "@/lib/display-name";
import { countdownText } from "@/lib/events/countdown";
import { formatEventDistance } from "@/lib/events/kinds";
import { formatDate } from "@/lib/format-date";
import type { FlagKind, StudentFlag } from "@/lib/student-flags";
import type { StudentInsight } from "@/lib/student-insights";
import { cn } from "@/lib/utils";

const FLAG_ICON: Record<FlagKind, LucideIcon> = {
  pain_reported: Activity,
  readiness_dropping: TrendingDown,
  no_checkin: CalendarX,
};

type Props = {
  insight: StudentInsight;
  timeZone: string;
  /** "YYYY-MM-DD" in the trainer's time zone, for the next event's countdown. */
  today: string;
  /** Right-hand side, e.g. an End coaching button. */
  children?: ReactNode;
};

/**
 * One student on the Students list: name (a link to their calendar), since
 * when, this week's done/planned, the last done workout, their next event
 * with its countdown, and the flags.
 */
export function StudentRow({ insight, timeZone, today, children }: Props) {
  const { relationship, thisWeek, lastDone, flags, nextEvent } = insight;
  const person = relationship.student;
  const name = displayName(person);
  const showEmail = person.email && person.email !== name;
  const href = `/app/students/${encodeURIComponent(person.id)}`;
  return (
    <div
      data-slot="student-row"
      data-flags={flags.map((f) => f.kind).join(" ")}
      className="flex flex-col gap-2"
    >
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <Link
            href={href}
            className="hover:text-brand truncate font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
          <span className="text-muted-foreground truncate text-sm">
            {showEmail && <>{person.email} · </>}
            since {formatDate(relationship.startedAt, timeZone)}
          </span>
        </div>
        {children}
      </div>
      <dl className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
        <div className="flex gap-1.5">
          <dt>This week</dt>
          <dd className="text-foreground tabular-nums" data-slot="this-week">
            {thisWeek.done} / {thisWeek.planned}
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt>Last workout</dt>
          <dd className="text-foreground" data-slot="last-done">
            {lastDone ? format(parseISO(lastDone), "d MMM") : "none yet"}
          </dd>
        </div>
        <div className="flex min-w-0 gap-1.5">
          <dt>Next event</dt>
          <dd className="text-foreground min-w-0" data-slot="next-event">
            {nextEvent ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <Flag className="text-brand size-3.5 shrink-0" aria-hidden />
                <span className="min-w-0 truncate">
                  {nextEvent.name}
                  {nextEvent.distanceM !== null && ` (${formatEventDistance(nextEvent.distanceM)})`}
                  {" · "}
                  <span className="tabular-nums">{countdownText(nextEvent.date, today)}</span>
                </span>
              </span>
            ) : (
              "none planned"
            )}
          </dd>
        </div>
      </dl>
      {flags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Flags for ${name}`}>
          {flags.map((flag) => (
            <FlagBadge key={flag.kind} flag={flag} />
          ))}
        </ul>
      )}
    </div>
  );
}

function FlagBadge({ flag }: { flag: StudentFlag }) {
  const Icon = FLAG_ICON[flag.kind];
  return (
    <li
      data-flag={flag.kind}
      title={flag.detail}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
        flag.kind === "pain_reported"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {flag.label}
      <span className="sr-only">: {flag.detail}</span>
    </li>
  );
}
