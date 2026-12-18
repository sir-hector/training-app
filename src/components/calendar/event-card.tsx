"use client";

import { Flag } from "lucide-react";
import type { CalendarEvent } from "@/db/schema";
import { countdownText } from "@/lib/events/countdown";
import { EVENT_KIND_LABEL } from "@/lib/events/kinds";

/**
 * An event on its day, above the workouts: a flag in the brand colour and
 * the name. Opens the event dialog (read-only for a trainer).
 */
export function EventCard({
  event,
  todayIso,
  onOpen,
}: {
  event: CalendarEvent;
  todayIso: string;
  onOpen: () => void;
}) {
  const countdown = countdownText(event.date, todayIso);
  return (
    <button
      type="button"
      data-slot="event-card"
      aria-label={`Event: ${event.name} (${EVENT_KIND_LABEL[event.kind]}), ${countdown}`}
      title={`${event.name} · ${countdown}`}
      // Don't let the click bubble to the cell (which adds a workout).
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="border-brand/50 bg-brand/10 text-foreground hover:bg-brand/20 focus-visible:ring-ring/60 flex min-w-0 items-center gap-1 rounded-md border px-0.5 py-0.5 text-left text-[0.65rem] leading-tight font-semibold outline-none focus-visible:ring-2 sm:px-1 sm:text-xs"
    >
      <Flag className="text-brand size-3 shrink-0 sm:size-3.5" aria-hidden />
      <span className="min-w-0 truncate">{event.name}</span>
    </button>
  );
}
