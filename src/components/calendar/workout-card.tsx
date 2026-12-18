"use client";

import { useOptimistic, useTransition } from "react";
import { useDraggable } from "@dnd-kit/react";
import { Activity, Check, Flame, MessageCircle } from "lucide-react";
import { setWorkoutDone } from "@/app/app/actions";
import type { Workout } from "@/db/schema";
import { PrBadge } from "@/components/workout-structure/pr-badge";
import { isAssigned } from "@/lib/calendar/assigned";
import { summarizeWithProgress } from "@/lib/workout-structure";
import { WORKOUT_TYPE_META } from "@/lib/workout-types";
import { cn } from "@/lib/utils";
import { useCalendar } from "./calendar-context";
import type { WorkoutDragData } from "./workout-drag";

type Props = {
  workout: Workout;
  /** Opens the edit dialog. */
  onEdit: () => void;
};

export function WorkoutCard({ workout, onEdit }: Props) {
  const calendar = useCalendar();
  // Only the calendar's owner marks workouts done (ADR 0001).
  const canToggle = calendar.access === "owner";
  // Moving is editing the date: the owner moves any workout, a trainer only
  // the ones they added (the server checks the same in its query).
  const canMove = calendar.access === "owner" || workout.createdBy === calendar.viewerId;
  const { ref: dragRef, isDragSource } = useDraggable<WorkoutDragData>({
    id: workout.id,
    data: { workout },
    disabled: !canMove,
  });
  const meta = WORKOUT_TYPE_META[workout.type];
  const Icon = meta.icon;
  const summary = workout.structure ? summarizeWithProgress(workout.structure) : null;
  const heading = summary ? `${meta.label} · ${summary}` : meta.label;
  // "from {trainer}" on assigned workouts; the name may be gone if that user was deleted.
  const from = isAssigned(workout)
    ? (calendar.creators[workout.createdBy as string] ?? "your trainer")
    : null;
  // Feedback only shows on done workouts (it survives un-marking, hidden).
  const effort = workout.done ? workout.effort : null;
  const pain = workout.done && workout.pain;
  const painLabel = pain
    ? `Pain reported${workout.painLocation ? `: ${workout.painLocation}` : ""}`
    : null;
  // Workout comments: count, and a dot while someone else's is unread.
  const comments = calendar.comments[workout.id];
  const commentsLabel = comments
    ? `${comments.commentCount} comment${comments.commentCount === 1 ? "" : "s"}${comments.unread ? ", unread" : ""}`
    : null;
  // A matching Strava activity to confirm: only ever present on the owner's
  // own calendar (the context is empty everywhere else).
  const stravaMatches = calendar.access === "owner" ? calendar.strava.byWorkout[workout.id] : null;
  const stravaLabel = stravaMatches?.length
    ? `Strava activity to confirm${stravaMatches.length > 1 ? ` (${stravaMatches.length})` : ""}`
    : null;
  // A personal record set by this (strength) workout, computed on the server.
  const records = calendar.records[workout.id];
  const recordLabel = records?.length ? `Personal record: ${records.join(", ")}` : null;
  const feedbackLabel = [
    recordLabel,
    stravaLabel,
    effort !== null && `effort ${effort}`,
    pain && "pain",
    from && `from ${from}`,
    commentsLabel,
  ]
    .filter(Boolean)
    .join(", ");

  // Flip immediately; React drops the optimistic value when the transition
  // ends and the revalidated server data (or the unchanged prop, on error)
  // takes over.
  const [done, setOptimisticDone] = useOptimistic(workout.done);
  const [pending, startTransition] = useTransition();

  const toggle = () => {
    const next = !done;
    startTransition(async () => {
      setOptimisticDone(next);
      const result = await setWorkoutDone(workout.id, next);
      if (!result.ok) console.error("[workout] setDone failed:", result.message);
    });
  };

  return (
    <div
      ref={dragRef}
      data-slot="workout-card"
      data-done={done || undefined}
      data-assigned={from ? true : undefined}
      title={workout.notes ? `${heading}: ${workout.notes}` : heading}
      // Pointer users can tap anywhere on the card; keyboard users get the
      // labelled button below. Stop propagation so the day's "add" doesn't fire.
      onClick={(e) => {
        e.stopPropagation();
        onEdit();
      }}
      className={cn(
        "group/card relative cursor-pointer hover:brightness-95",
        "flex min-w-0 items-center gap-1 rounded-md px-0.5 py-0.5 text-[0.65rem] leading-tight font-medium transition-opacity sm:px-1 sm:text-xs",
        // Badges that don't fit (the comment badge first) go to a second line.
        "flex-wrap gap-y-0.5",
        meta.cardClass,
        done && "opacity-55",
        // Draggable: a long-press on touch must not select text or open the
        // iOS callout. The card stays put, faded, while its copy is dragged.
        canMove && "touch-manipulation select-none [-webkit-touch-callout:none]",
        isDragSource && "opacity-40",
      )}
    >
      {canToggle ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Mark ${meta.label} as not done` : `Mark ${meta.label} as done`}
          aria-busy={pending || undefined}
          title={done ? "Mark as not done" : "Mark as done"}
          // Pressing the toggle never starts a drag (`NO_DRAG`).
          data-no-drag=""
          // Don't let the click bubble to the day cell (which opens the dialog).
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
          onKeyDown={(e) => e.stopPropagation()}
          className={cn(
            "focus-visible:ring-ring/60 relative grid size-3.5 shrink-0 place-items-center rounded-full border border-current outline-none focus-visible:ring-2 sm:size-4",
            // Phones: a card is about as wide as this circle, so a tap meant to
            // open the workout kept marking it done. Below `sm` the toggle is
            // for screen readers only, the card opens on tap, and marking done
            // happens in the dialog. The marker below shows the state instead.
            "max-sm:sr-only",
            // Enlarge the hit area beyond the visual circle for touch.
            "after:absolute after:-inset-1.5 after:content-['']",
            // Mouse/trackpad: sit on the right and appear on hover or focus.
            // Once done it stays visible so the state is readable at a glance.
            // Touch screens can't hover, so there it stays put on the left.
            "pointer-fine:order-last pointer-fine:transition-opacity",
            !done &&
              "pointer-fine:opacity-0 pointer-fine:group-hover/card:opacity-100 pointer-fine:focus-visible:opacity-100",
            done ? "bg-current" : "pointer-fine:hover:bg-current/15",
          )}
        >
          {done ? (
            <Check className="text-background size-2.5 sm:size-3" strokeWidth={3} aria-hidden />
          ) : (
            <>
              {/* Touch: the circle doubles as the type icon. */}
              <Icon className="size-2 sm:size-2.5 pointer-fine:hidden" aria-hidden />
              {/* Mouse: an outlined check hints at what clicking does. */}
              <Check
                className="hidden size-2.5 sm:size-3 pointer-fine:block"
                strokeWidth={3}
                aria-hidden
              />
            </>
          )}
        </button>
      ) : null}
      {/* A trainer sees the state but can't change it: no control, just a
          marker. The owner sees the same marker on phones, where the toggle
          above is screen-reader only (and the marker is hidden from them). */}
      <span
        data-slot="done-marker"
        role={canToggle ? undefined : "img"}
        aria-hidden={canToggle || undefined}
        aria-label={canToggle ? undefined : done ? `${meta.label} done` : `${meta.label} planned`}
        className={cn(
          "grid size-3.5 shrink-0 place-items-center rounded-full border border-current sm:size-4",
          // Mirror the owner's toggle: on the right with a mouse, hidden until done.
          "pointer-fine:order-last",
          done ? "bg-current" : "pointer-fine:hidden",
          canToggle && "sm:hidden",
        )}
      >
        {done ? (
          <Check className="text-background size-2.5 sm:size-3" strokeWidth={3} aria-hidden />
        ) : (
          <Icon className="size-2 sm:size-2.5 pointer-fine:hidden" aria-hidden />
        )}
      </span>
      <Icon className="hidden size-3 shrink-0 sm:size-3.5 pointer-fine:block" aria-hidden />
      <button
        type="button"
        aria-label={`Edit ${heading}${workout.notes ? `: ${workout.notes}` : ""}${feedbackLabel ? ` (${feedbackLabel})` : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onEdit();
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className={cn(
          "focus-visible:ring-ring/60 min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2",
          // Keep the name readable however many badges the card has.
          "sr-only sm:not-sr-only sm:min-w-8 sm:truncate",
          done && "line-through",
        )}
      >
        <span className="block truncate">{meta.label}</span>
        {summary && (
          <span className="block truncate text-[0.65rem] font-normal opacity-75">{summary}</span>
        )}
        {from && (
          <span
            data-slot="assigned-marker"
            className="block truncate text-[0.65rem] font-normal italic opacity-75"
          >
            from {from}
          </span>
        )}
      </button>
      {stravaLabel && (
        <span
          data-slot="strava-mark"
          role="img"
          aria-label={stravaLabel}
          title={stravaLabel}
          className="bg-strava text-strava-foreground inline-flex size-3.5 shrink-0 items-center justify-center rounded-sm sm:size-4"
        >
          <Activity className="size-2.5 sm:size-3" strokeWidth={3} aria-hidden />
        </span>
      )}
      {recordLabel && <PrBadge label={recordLabel} />}
      {effort !== null && (
        <span
          data-slot="effort-badge"
          role="img"
          aria-label={`Effort ${effort} of 10`}
          title={`Effort ${effort} of 10`}
          // Phone cells are ~46px wide: number only there, flame from `sm` up.
          className="bg-foreground/10 inline-flex h-3.5 shrink-0 items-center gap-px rounded-sm px-0.5 text-[0.6rem] leading-none font-semibold tabular-nums sm:h-4 sm:px-1"
        >
          <Flame className="hidden size-2.5 sm:block" aria-hidden />
          {effort}
        </span>
      )}
      {comments && commentsLabel && (
        <span
          data-slot="comment-badge"
          data-unread={comments.unread || undefined}
          role="img"
          aria-label={commentsLabel}
          title={commentsLabel}
          // Last, so it's the one that wraps when the row is full.
          className="bg-foreground/10 relative order-last inline-flex h-3.5 shrink-0 items-center gap-px rounded-sm px-0.5 text-[0.6rem] leading-none font-semibold tabular-nums sm:h-4 sm:px-1"
        >
          <MessageCircle className="size-2.5" aria-hidden />
          {comments.commentCount}
          {comments.unread && (
            <span
              data-slot="unread-dot"
              aria-hidden
              className="bg-brand ring-background absolute -top-0.5 -right-0.5 size-1.5 rounded-full ring-1 sm:-top-1 sm:-right-1 sm:size-2"
            />
          )}
        </span>
      )}
      {painLabel && (
        <span
          data-slot="pain-marker"
          role="img"
          aria-label={painLabel}
          title={painLabel}
          // Phone: pinned to the card's corner so it costs no width; desktop: in the row.
          className="bg-destructive ring-background absolute -top-0.5 -right-0.5 inline-block size-2 shrink-0 rounded-full ring-1 sm:static sm:size-2.5"
        />
      )}
    </div>
  );
}
