"use client";

import { useOptimistic, useState } from "react";
import { useDroppable } from "@dnd-kit/react";
import type { CalendarEvent, DailyCheckin, Workout } from "@/db/schema";
import type { GridDay } from "@/lib/calendar-grid";
import type { ReadinessCheckin } from "@/lib/checkins-repo";
import { cn } from "@/lib/utils";
import { useCalendar } from "./calendar-context";
import type { StravaSuggestion } from "@/lib/strava/suggestions";
import type { AddKind } from "./add-kind-toggle";
import { CheckinDialog } from "./checkin-dialog";
import { EventCard } from "./event-card";
import { EventDialog } from "./event-dialog";
import { StravaActivityDialog } from "./strava-activity-dialog";
import { activityName } from "./strava-suggestions-section";
import { WorkoutCard } from "./workout-card";
import { WorkoutDialog, type OptimisticChange } from "./workout-dialog";

type Props = {
  day: GridDay;
  isToday: boolean;
  /** "YYYY-MM-DD" of today, the latest day a check-in can be recorded for. */
  todayIso: string;
  workouts: Workout[];
  /**
   * This day's daily check-in, if recorded. A trainer's view gets the
   * weight-free `ReadinessCheckin`; only the owner can open it.
   */
  checkin?: DailyCheckin | ReadinessCheckin;
  /** This day's events, shown above the workouts. */
  events: CalendarEvent[];
};

/**
 * One calendar cell. Clicking empty space adds a workout (or, on the
 * owner's calendar, an event); clicking a card edits it; clicking an event
 * opens it; clicking the check-in dot edits that day's check-in.
 */
export function DayCell({ day, isToday, todayIso, workouts, checkin, events }: Props) {
  // Check-ins are the owner's own report: a trainer sees the dot, not the
  // form, and never gets the weight (the readiness read has no such column).
  const calendar = useCalendar();
  const ownCalendar = calendar.access === "owner";
  // Strava activities that matched no workout: the owner's alone, and the
  // context holds none anywhere else.
  const stravaChips = ownCalendar ? (calendar.strava.unmatched[day.iso] ?? []) : [];
  const editableCheckin = ownCalendar && checkin && "weightKg" in checkin ? checkin : undefined;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Workout | undefined>(undefined);
  // Which dialog `open` shows: a workout's, or an event's. Adding starts as a
  // workout; the owner can switch the add dialog to an event.
  const [kind, setKind] = useState<AddKind>("workout");
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | undefined>(undefined);
  // Bumped on every open so the dialog remounts with a fresh form.
  const [session, setSession] = useState(0);
  const [checkinOpen, setCheckinOpen] = useState(false);
  const [checkinSession, setCheckinSession] = useState(0);
  const [stravaActivity, setStravaActivity] = useState<StravaSuggestion | null>(null);
  const [stravaOpen, setStravaOpen] = useState(false);
  const [stravaSession, setStravaSession] = useState(0);
  // A drop target for dragged workout cards, keyed by its date (`workout-drag`).
  const { ref: dropRef, isDropTarget } = useDroppable({ id: day.iso });

  // Optimistic view of this day's workouts. Reverts to the server data
  // (revalidated by the action) once the transition settles.
  const [visible, applyOptimistic] = useOptimistic(
    workouts,
    (current: Workout[], change: OptimisticChange) => {
      if (change.kind === "delete") return current.filter((w) => w.id !== change.id);
      // Moved to another day: drop it here; the target cell picks it up on revalidate.
      if (change.workout.date !== day.iso) return current.filter((w) => w.id !== change.workout.id);
      return current.map((w) => (w.id === change.workout.id ? change.workout : w));
    },
  );

  const openDialog = (workout?: Workout) => {
    setKind("workout");
    setEditingEvent(undefined);
    setEditing(workout);
    setSession((n) => n + 1);
    setOpen(true);
  };
  const openEvent = (event: CalendarEvent) => {
    setKind("event");
    setEditing(undefined);
    setEditingEvent(event);
    setSession((n) => n + 1);
    setOpen(true);
  };
  const openCheckin = () => {
    setCheckinSession((n) => n + 1);
    setCheckinOpen(true);
  };

  return (
    <>
      <div
        ref={dropRef}
        role="gridcell"
        data-drop-target={isDropTarget || undefined}
        aria-label={`${day.iso}, ${visible.length} workout${visible.length === 1 ? "" : "s"}${events.length > 0 ? `, ${events.length} event${events.length === 1 ? "" : "s"}` : ""}${checkin ? ", checked in" : ""}`}
        aria-current={isToday ? "date" : undefined}
        tabIndex={0}
        onClick={() => openDialog()}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openDialog();
          }
        }}
        className={cn(
          "bg-card hover:bg-muted focus-visible:ring-ring/50 flex min-h-14 cursor-pointer flex-col gap-1 rounded-lg border p-1 transition-colors outline-none focus-visible:ring-3 sm:min-h-24 sm:p-2",
          !day.inMonth && "text-muted-foreground/50 bg-transparent",
          isToday && "border-brand ring-brand/25 ring-2",
          isDropTarget && "border-brand bg-muted ring-brand/50 ring-2",
        )}
      >
        <div className="flex items-center justify-between gap-1">
          <span
            className={cn(
              "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums sm:text-sm",
              isToday && "bg-brand text-brand-foreground",
            )}
          >
            {day.day}
          </span>
          {checkin && !editableCheckin && (
            <span
              role="img"
              aria-label={`Checked in on ${day.iso}`}
              title="Checked in"
              className="bg-brand block size-2 shrink-0 rounded-full sm:size-2.5"
            />
          )}
          {editableCheckin && (
            <button
              type="button"
              aria-label={`Edit check-in for ${day.iso}`}
              title="Checked in · edit"
              // Don't let the click bubble to the cell (which adds a workout).
              onClick={(e) => {
                e.stopPropagation();
                openCheckin();
              }}
              onKeyDown={(e) => e.stopPropagation()}
              className="focus-visible:ring-ring/60 relative size-2 shrink-0 rounded-full outline-none focus-visible:ring-2 sm:size-2.5"
            >
              {/* Enlarge the hit area beyond the visual dot for touch. */}
              <span className="absolute -inset-2.5" aria-hidden />
              <span className="bg-brand block size-full rounded-full" aria-hidden />
            </button>
          )}
        </div>
        {(events.length > 0 || visible.length > 0 || stravaChips.length > 0) && (
          <div className="flex min-w-0 flex-col gap-0.5">
            {events.map((e) => (
              <EventCard key={e.id} event={e} todayIso={todayIso} onOpen={() => openEvent(e)} />
            ))}
            {visible.map((w) => (
              <WorkoutCard key={w.id} workout={w} onEdit={() => openDialog(w)} />
            ))}
            {stravaChips.map((a) => (
              <button
                key={a.id}
                type="button"
                data-slot="strava-chip"
                aria-label={`Strava: ${activityName(a)}. Add as done workout`}
                title={`Strava: ${activityName(a)}`}
                // Don't let the click bubble to the cell (which adds a workout).
                onClick={(e) => {
                  e.stopPropagation();
                  setStravaActivity(a);
                  setStravaSession((n) => n + 1);
                  setStravaOpen(true);
                }}
                onKeyDown={(e) => e.stopPropagation()}
                className="text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-ring/60 flex min-w-0 items-center gap-1 rounded-md border border-dashed px-0.5 py-0.5 text-left text-[0.65rem] leading-tight outline-none focus-visible:ring-2 sm:px-1 sm:text-xs"
              >
                <span className="bg-strava size-1.5 shrink-0 rounded-full" aria-hidden />
                <span className="min-w-0 truncate">
                  {/* Phone cells are ~46px wide: the name alone there. */}
                  <span className="hidden sm:inline">Strava: </span>
                  {activityName(a)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
      {kind === "event" ? (
        <EventDialog
          key={session}
          dateIso={day.iso}
          // The revalidated row, if it's still on this day.
          event={editingEvent && (events.find((e) => e.id === editingEvent.id) ?? editingEvent)}
          todayIso={todayIso}
          open={open}
          onOpenChange={setOpen}
          onAddWorkout={ownCalendar && !editingEvent ? () => setKind("workout") : undefined}
        />
      ) : (
        <WorkoutDialog
          key={session}
          dateIso={day.iso}
          // The live (optimistic, then revalidated) row, so changes made without
          // closing the dialog (ticking exercises off) show up in it.
          workout={editing && (visible.find((w) => w.id === editing.id) ?? editing)}
          open={open}
          onOpenChange={setOpen}
          onOptimistic={applyOptimistic}
          // Only the owner adds events (a trainer's view is read-only).
          onAddEvent={ownCalendar && !editing ? () => setKind("event") : undefined}
        />
      )}
      {stravaActivity && (
        <StravaActivityDialog
          key={`${stravaActivity.id}-${stravaSession}`}
          activity={stravaActivity}
          open={stravaOpen}
          onOpenChange={setStravaOpen}
        />
      )}
      {editableCheckin && (
        <CheckinDialog
          key={`checkin-${checkinSession}`}
          open={checkinOpen}
          onOpenChange={setCheckinOpen}
          today={todayIso}
          initialDate={day.iso}
          initial={editableCheckin}
        />
      )}
    </>
  );
}
