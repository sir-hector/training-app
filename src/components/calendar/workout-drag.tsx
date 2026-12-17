"use client";

import { useCallback, useEffect, useMemo, useOptimistic, useState, useTransition } from "react";
import { DragDropProvider, DragOverlay } from "@dnd-kit/react";
import {
  Accessibility,
  Feedback,
  PointerActivationConstraints,
  PointerSensor,
  type DragDropManagerInput,
} from "@dnd-kit/dom";
import { moveWorkout } from "@/app/app/actions";
import type { Workout } from "@/db/schema";
import { WORKOUT_TYPE_META } from "@/lib/workout-types";
import { cn } from "@/lib/utils";
import { useCalendar } from "./calendar-context";

/**
 * Dragging a workout card onto another day of the month grid (#59), with
 * dnd-kit (`@dnd-kit/react`). Cards are draggables (`useWorkoutDraggable`),
 * day cells droppables keyed by their ISO date, so a drop can only land on a
 * day the grid shows, padding days included.
 *
 * Pointer only: a mouse drags after moving a few pixels; a finger first
 * long-presses, so a tap still opens the workout and a swipe still scrolls.
 * The keyboard and screen-reader path is the Date field in the workout's
 * dialog, so dnd-kit's keyboard sensor and its "press space to pick up"
 * instructions are left out; the result of a drop is announced instead.
 */

/** Marks an element inside a card that never starts a drag (the done toggle). */
const NO_DRAG = "data-no-drag";

/** What each draggable card carries, for the drop handler and the overlay. */
export type WorkoutDragData = { workout: Workout };

const sensors: DragDropManagerInput["sensors"] = [
  PointerSensor.configure({
    activationConstraints(event) {
      if (event.pointerType === "touch") {
        // Long-press: hold still for 300ms. Moving sooner is a scroll, and
        // lifting sooner is a tap that opens the workout.
        return [new PointerActivationConstraints.Delay({ value: 300, tolerance: 8 })];
      }
      // Mouse and pen: a few pixels of movement, so a click still opens it.
      return [new PointerActivationConstraints.Distance({ value: 5 })];
    },
    // The whole card drags, including its "Edit" button (dnd-kit's default
    // skips buttons); only the done toggle doesn't.
    preventActivation(event) {
      return event.target instanceof Element && event.target.closest(`[${NO_DRAG}]`) !== null;
    },
  }),
];

// Our own live region announces the move, and the overlay doesn't fly back
// to where the card started: the card itself has already moved.
const plugins: DragDropManagerInput["plugins"] = (defaults) => [
  ...defaults.filter((p) => p !== Accessibility && p !== Feedback),
  Feedback.configure({ dropAnimation: null }),
];

type Move = { id: string; date: string };

type MoveStatus =
  { kind: "idle" } | { kind: "moved"; message: string } | { kind: "error"; message: string };

/** "Friday 15 July", for the announcement (the date is a plain calendar day). */
function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

function byDateThenCreated(a: Workout, b: Workout): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

/**
 * The month grid's workouts with moves applied at once (optimistic). React
 * drops the optimistic value when the save's transition ends: the server
 * data has the workout on its new day by then, or, if the save failed, the
 * card snaps back to where it was and `status` says why.
 */
export function useWorkoutMoves(workouts: Workout[]) {
  const calendar = useCalendar();
  const [visible, applyMove] = useOptimistic(workouts, (current: Workout[], move: Move) =>
    current
      .map((w) => (w.id === move.id ? { ...w, date: move.date } : w))
      // The server's order (date, then creation), so nothing jumps on revalidate.
      .sort(byDateThenCreated),
  );
  const [, startTransition] = useTransition();
  const [status, setStatus] = useState<MoveStatus>({ kind: "idle" });

  // Errors stay a few seconds, then clear.
  useEffect(() => {
    if (status.kind !== "error") return;
    const timer = setTimeout(() => setStatus({ kind: "idle" }), 6000);
    return () => clearTimeout(timer);
  }, [status]);

  const move = useCallback(
    (workout: Workout, date: string) => {
      const label = WORKOUT_TYPE_META[workout.type].label;
      setStatus({ kind: "idle" });
      startTransition(async () => {
        applyMove({ id: workout.id, date });
        const result = await moveWorkout(workout.id, date, calendar.ownerId);
        setStatus(
          result.ok
            ? { kind: "moved", message: `Moved ${label} to ${dayLabel(date)}.` }
            : { kind: "error", message: `Couldn't move ${label}: ${result.message}` },
        );
      });
    },
    [applyMove, calendar.ownerId],
  );

  return { visible, move, status };
}

type ProviderProps = {
  /** ISO dates of every day the grid shows: the only valid drop targets. */
  days: readonly string[];
  onMove: (workout: Workout, date: string) => void;
  children: React.ReactNode;
};

export function WorkoutDragProvider({ days, onMove, children }: ProviderProps) {
  const daySet = useMemo(() => new Set(days), [days]);
  return (
    <DragDropProvider
      sensors={sensors}
      plugins={plugins}
      onDragEnd={(event) => {
        const { source, target } = event.operation;
        if (event.canceled || !source || !target) return;
        const data = source.data as WorkoutDragData | undefined;
        const date = String(target.id);
        if (!data || !daySet.has(date) || date === data.workout.date) return;
        onMove(data.workout, date);
      }}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {(source) => {
          const data = source.data as WorkoutDragData | undefined;
          return data ? <WorkoutDragPreview workout={data.workout} /> : null;
        }}
      </DragOverlay>
    </DragDropProvider>
  );
}

/** The card as it follows the pointer: type icon and label, in its colours. */
function WorkoutDragPreview({ workout }: { workout: Workout }) {
  const meta = WORKOUT_TYPE_META[workout.type];
  const Icon = meta.icon;
  return (
    <div
      data-slot="workout-drag-preview"
      className={cn(
        "flex min-w-0 cursor-grabbing items-center gap-1 rounded-md px-1 py-0.5 text-xs leading-tight font-medium shadow-lg",
        meta.cardClass,
        workout.done && "opacity-75",
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{meta.label}</span>
    </div>
  );
}

/** The outcome of the last drop: announced, and shown when it failed. */
export function MoveStatusMessage({ status }: { status: MoveStatus }) {
  return (
    <>
      <p role="status" className="sr-only">
        {status.kind === "moved" ? status.message : ""}
      </p>
      <p role="alert" className="text-destructive min-h-0 text-sm empty:hidden">
        {status.kind === "error" ? status.message : ""}
      </p>
    </>
  );
}
