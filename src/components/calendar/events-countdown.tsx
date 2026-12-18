import Link from "next/link";
import { format, parseISO } from "date-fns";
import { Flag } from "lucide-react";
import type { CalendarEvent } from "@/db/schema";
import { countdownText } from "@/lib/events/countdown";
import { formatEventDistance } from "@/lib/events/kinds";
import { monthHref } from "./month-nav";

/**
 * Every upcoming event (today onward), nearest first, each with its
 * countdown; tapping one jumps to its month. On a phone it is one row that
 * scrolls sideways, so however many events there are the calendar stays in
 * view; wider screens wrap, up to about three rows, then scroll.
 */
export function EventsCountdown({
  events,
  todayIso,
  basePath,
}: {
  /** From `calendarEvents.upcoming`: today or later, nearest first. */
  events: CalendarEvent[];
  todayIso: string;
  basePath: string;
}) {
  if (events.length === 0) return null;
  return (
    <section aria-label="Upcoming events" data-slot="events-countdown" className="-mx-3 sm:mx-0">
      <ul className="flex snap-x scroll-px-3 gap-2 overflow-x-auto px-3 pb-1 sm:max-h-32 sm:scroll-px-0 sm:flex-wrap sm:overflow-y-auto sm:px-0">
        {events.map((event) => {
          const countdown = countdownText(event.date, todayIso);
          const date = parseISO(event.date);
          const distance = event.distanceM !== null ? formatEventDistance(event.distanceM) : null;
          return (
            <li key={event.id} className="max-w-[85%] shrink-0 snap-start sm:max-w-xs">
              <Link
                href={monthHref(basePath, {
                  year: Number(event.date.slice(0, 4)),
                  month: Number(event.date.slice(5, 7)),
                })}
                data-slot="event-countdown-item"
                title={`${event.name}${distance ? ` (${distance})` : ""} · ${format(date, "EEEE, d MMMM yyyy")}`}
                className="bg-card hover:bg-muted focus-visible:ring-ring/50 border-brand/40 flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm transition-colors outline-none focus-visible:ring-3"
              >
                <Flag className="text-brand size-4 shrink-0" aria-hidden />
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="truncate font-medium">{event.name}</span>
                  <span className="text-muted-foreground truncate text-xs">
                    <span className="text-foreground font-semibold tabular-nums">{countdown}</span>
                    {" · "}
                    {format(date, "d MMM yyyy")}
                    {distance && ` · ${distance}`}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
