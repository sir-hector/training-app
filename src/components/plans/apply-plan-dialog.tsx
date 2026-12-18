"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { CalendarCheck, CalendarDays, CalendarPlus, CalendarX2, Flag, Loader2 } from "lucide-react";
import {
  applyPlan,
  applyPlanToEvent,
  previewApplyPlan,
  previewApplyPlanToEvent,
  type ApplyPlanPreview,
  type ApplyPlanResult,
  type ApplyToEventPreview,
  type PlanTooLong,
} from "@/app/app/plans/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { EventKind } from "@/lib/events/kinds";
import { isIsoDate, nextMondayOnOrAfter, planDateRange, snapToMonday } from "@/lib/plan-dates";
import { cn } from "@/lib/utils";

/** An upcoming event the plan can be placed to end on. */
export type EventOption = { id: string; date: string; name: string; kind: EventKind };

/** A student the plan can be applied to, with the name shown in the UI and their upcoming events. */
export type StudentOption = { id: string; name: string; events?: EventOption[] };

type Props = {
  planId: string;
  planName: string;
  weeks: number;
  workoutCount: number;
  /** Server's "today", "YYYY-MM-DD"; the default start is the next Monday. */
  todayIso: string;
  /** The user's own upcoming events, nearest first, to end the plan on. */
  events?: EventOption[];
  /** The user's active students; the "Whose calendar" select only shows when there are any. */
  students?: StudentOption[];
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const long = (iso: string) => format(parseISO(iso), "EEE d MMM yyyy");

/** The select's value for the user's own calendar (user ids never collide with it). */
const ME = "me";

/**
 * Pick a start (snapped to its week's Monday), or an event for the plan to
 * end on (its last week is the event's week), preview, confirm.
 */
export function ApplyPlanDialog({
  planId,
  planName,
  weeks,
  workoutCount,
  todayIso,
  events = [],
  students = [],
}: Props) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const empty = workoutCount === 0;

  return (
    <>
      <Button
        type="button"
        onClick={() => {
          setSession((n) => n + 1);
          setOpen(true);
        }}
        disabled={empty}
        title={empty ? "Add a workout to the plan first" : undefined}
      >
        <CalendarPlus data-icon="inline-start" />
        Apply to calendar
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-md">
          {/* Remount per opening so a finished apply never lingers. */}
          <ApplyBody
            key={session}
            planId={planId}
            planName={planName}
            weeks={weeks}
            workoutCount={workoutCount}
            todayIso={todayIso}
            events={events}
            students={students}
            onClose={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Per target and start Monday: undefined while loading, or the server's answer. */
type Previews = Record<string, ApplyPlanPreview>;
/** Per target, event and "start this Monday instead": the same, for ending on an event. */
type EventPreviews = Record<string, ApplyToEventPreview>;

const PREVIEW_FAILED = { ok: false, message: "Preview unavailable." } as const;

/** How the plan is placed: from a start Monday, or so it ends on an event. */
type Placement = "start" | "event";

const PLACEMENTS: { value: Placement; label: string; icon: typeof Flag }[] = [
  { value: "start", label: "Start on a date", icon: CalendarDays },
  { value: "event", label: "End on an event", icon: Flag },
];

const eventKey = (target: string | undefined, eventId: string, startThisWeek: boolean) =>
  `${target ?? ME}:${eventId}:${startThisWeek ? "this-week" : "fit"}`;

function ApplyBody({
  planId,
  planName,
  weeks,
  workoutCount,
  todayIso,
  events = [],
  students = [],
  onClose,
}: Props & { onClose: () => void }) {
  const [placement, setPlacement] = useState<Placement>("start");
  const [date, setDate] = useState(() => nextMondayOnOrAfter(todayIso));
  const [targetId, setTargetId] = useState(ME);
  const student = students.find((s) => s.id === targetId) ?? null;
  // Who the workouts land with; undefined means the caller's own calendar.
  const targetUserId = student?.id;
  const calendar = student ? `${student.name}’s calendar` : "your calendar";
  const eventsOf = useCallback(
    (target: string) =>
      target === ME ? events : (students.find((s) => s.id === target)?.events ?? []),
    [events, students],
  );
  const targetEvents = eventsOf(targetId);
  const [eventId, setEventId] = useState(() => events[0]?.id ?? "");
  const event = targetEvents.find((e) => e.id === eventId) ?? null;
  const [startThisWeek, setStartThisWeek] = useState(false);
  const [previews, setPreviews] = useState<Previews>({});
  const [eventPreviews, setEventPreviews] = useState<EventPreviews>({});
  const [result, setResult] = useState<ApplyPlanResult | PlanTooLong | null>(null);
  const [pending, startApply] = useTransition();
  const requested = useRef(new Set<string>());

  const valid = isIsoDate(date);
  const start = valid ? snapToMonday(date) : null;
  const range = start ? planDateRange(start, weeks) : null;
  const done = result?.ok ? result : null;

  // Fetch each (target, start) preview once. State is only set when the
  // request settles, so the loading state is simply "no answer yet".
  const requestPreview = useCallback(
    (target: string | undefined, monday: string) => {
      const key = `${target ?? ME}:${monday}`;
      if (requested.current.has(key)) return;
      requested.current.add(key);
      const settle = (preview: ApplyPlanPreview) =>
        setPreviews((prev) => ({ ...prev, [key]: preview }));
      previewApplyPlan(planId, monday, target).then(settle, () => settle(PREVIEW_FAILED));
    },
    [planId],
  );

  // Likewise per (target, event, start this Monday instead).
  const requestEventPreview = useCallback(
    (target: string | undefined, id: string, thisWeek: boolean) => {
      if (!id) return;
      const key = `event:${eventKey(target, id, thisWeek)}`;
      if (requested.current.has(key)) return;
      requested.current.add(key);
      const settle = (preview: ApplyToEventPreview) =>
        setEventPreviews((prev) => ({ ...prev, [eventKey(target, id, thisWeek)]: preview }));
      previewApplyPlanToEvent(planId, id, target, thisWeek).then(settle, () =>
        settle(PREVIEW_FAILED),
      );
    },
    [planId],
  );

  // The initial start date; later ones are requested from the change handlers.
  const initialStart = useRef(start);
  useEffect(() => {
    if (initialStart.current) requestPreview(undefined, initialStart.current);
  }, [requestPreview]);

  const changePlacement = (next: Placement) => {
    setPlacement(next);
    if (next === "event") requestEventPreview(targetUserId, eventId, startThisWeek);
    else if (start) requestPreview(targetUserId, start);
  };

  const changeDate = (value: string) => {
    setDate(value);
    if (isIsoDate(value)) requestPreview(targetUserId, snapToMonday(value));
  };

  const changeTarget = (value: string | null) => {
    const next = value ?? ME;
    const nextUserId = next === ME ? undefined : next;
    const nextEventId = eventsOf(next)[0]?.id ?? "";
    setTargetId(next);
    setEventId(nextEventId);
    setStartThisWeek(false);
    if (placement === "event") requestEventPreview(nextUserId, nextEventId, false);
    else if (start) requestPreview(nextUserId, start);
  };

  const changeEvent = (value: string | null) => {
    const next = value ?? "";
    setEventId(next);
    setStartThisWeek(false);
    requestEventPreview(targetUserId, next, false);
  };

  const changeStartThisWeek = (value: boolean) => {
    setStartThisWeek(value);
    requestEventPreview(targetUserId, eventId, value);
  };

  // Ending on an event: the plain answer says whether the plan fits; when it
  // doesn't and the user starts this Monday instead, the second one counts.
  const fitAnswer = event ? eventPreviews[eventKey(targetUserId, event.id, false)] : undefined;
  const tooLong = fitAnswer && !fitAnswer.ok && fitAnswer.tooLong ? fitAnswer : null;
  const eventPreview = event
    ? tooLong && startThisWeek
      ? eventPreviews[eventKey(targetUserId, event.id, true)]
      : tooLong
        ? undefined
        : fitAnswer
    : undefined;
  const eventLoaded = eventPreview?.ok ? eventPreview : null;

  const preview = start ? previews[`${targetUserId ?? ME}:${start}`] : undefined;
  const loaded = preview?.ok ? preview : null;
  // If the preview fails, fall back to the plan's own count and let the
  // server skip duplicates anyway. Ending on an event waits for the
  // server, which decides which plan days are left out.
  const toAdd =
    placement === "event" ? (eventLoaded?.toAdd ?? 0) : loaded ? loaded.toAdd : workoutCount;
  const nothingToAdd =
    placement === "event"
      ? eventLoaded !== null && eventLoaded.toAdd === 0
      : loaded !== null && loaded.toAdd === 0;
  const canApply =
    placement === "event" ? eventLoaded !== null && !nothingToAdd : !!start && !nothingToAdd;

  const confirm = () => {
    if (placement === "event") {
      if (!event) return;
      startApply(async () =>
        setResult(await applyPlanToEvent(planId, event.id, targetUserId, startThisWeek)),
      );
      return;
    }
    if (!start) return;
    startApply(async () => setResult(await applyPlan(planId, start, targetUserId)));
  };

  if (done) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Plan applied</DialogTitle>
          <DialogDescription data-testid="apply-result">
            Added {plural(done.created, "workout")}
            {student && ` to ${calendar}`}
            {done.skipped > 0 && `, skipped ${done.skipped} already on ${calendar}`}.{" "}
            {long(done.from)} to {long(done.to)}.
          </DialogDescription>
        </DialogHeader>
        <div />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Link
            href={`${student ? `/app/students/${encodeURIComponent(student.id)}` : "/app"}?month=${done.month}`}
            className={cn(buttonVariants({ variant: "default" }))}
          >
            <CalendarCheck data-icon="inline-start" aria-hidden />
            Open {format(parseISO(`${done.month}-01`), "MMMM yyyy")}
          </Link>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Apply to calendar</DialogTitle>
        <DialogDescription>
          Adds the workouts in “{planName}” to {calendar}. Any already there are skipped.
        </DialogDescription>
      </DialogHeader>

      <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-0.5">
        {students.length > 0 && (
          <Field>
            <FieldLabel htmlFor="apply-target">Whose calendar</FieldLabel>
            <Select
              items={[
                { value: ME, label: "Me" },
                ...students.map((s) => ({ value: s.id, label: s.name })),
              ]}
              value={targetId}
              onValueChange={changeTarget}
              disabled={pending}
            >
              <SelectTrigger id="apply-target" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ME}>Me</SelectItem>
                {students.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              {student
                ? `Workouts are added to ${student.name}’s calendar as assigned by you.`
                : "Pick a student to plan their calendar instead of yours."}
            </FieldDescription>
          </Field>
        )}

        <div
          role="group"
          aria-label="Place the plan"
          data-slot="apply-placement"
          className="bg-muted grid grid-cols-2 gap-0.5 self-stretch rounded-lg p-0.5 sm:self-start"
        >
          {PLACEMENTS.map(({ value, label, icon: Icon }) => {
            const pressed = value === placement;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={pressed}
                disabled={pending}
                onClick={() => {
                  if (!pressed) changePlacement(value);
                }}
                className={cn(
                  "focus-visible:ring-ring/50 inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-3 disabled:opacity-50",
                  pressed
                    ? "bg-background text-foreground dark:bg-input/60 shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {label}
              </button>
            );
          })}
        </div>

        {placement === "start" ? (
          <>
            <Field>
              <FieldLabel htmlFor="apply-start">Start date</FieldLabel>
              <input
                id="apply-start"
                type="date"
                value={date}
                onChange={(e) => changeDate(e.target.value)}
                required
                aria-invalid={!valid}
                className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 dark:scheme-dark"
              />
              <FieldDescription>
                Plans start on a Monday.
                {start && start !== date && ` Starts ${long(start)}, the Monday of that week.`}
              </FieldDescription>
            </Field>

            {range ? (
              <div className="bg-muted flex flex-col gap-2 rounded-lg p-3 text-sm">
                <dl aria-label="Preview" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  <dt className="text-muted-foreground">From</dt>
                  <dd data-testid="apply-from">{long(range.from)}</dd>
                  <dt className="text-muted-foreground">To</dt>
                  <dd data-testid="apply-to">{long(range.to)}</dd>
                  <dt className="text-muted-foreground">Adds</dt>
                  <dd data-testid="apply-count">
                    {plural(toAdd, "workout")} over {plural(weeks, "week")}
                  </dd>
                </dl>
                <div aria-live="polite" className="flex flex-col gap-1 empty:hidden">
                  {!preview && <Checking calendar={calendar} />}
                  {preview && !preview.ok && (
                    <p className="text-muted-foreground">
                      Couldn’t check {calendar}. Workouts already there are still skipped.
                    </p>
                  )}
                  {loaded && <MatchLines calendar={calendar} {...loaded} />}
                </div>
              </div>
            ) : (
              <p className="text-destructive text-sm">Pick a valid date.</p>
            )}
          </>
        ) : targetEvents.length === 0 ? (
          <p data-testid="apply-no-events" className="text-muted-foreground text-sm">
            {student
              ? `${student.name} has no upcoming events. Only they can add one, on their calendar.`
              : "You have no upcoming events. Add one on your calendar first."}
          </p>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor="apply-event">Event</FieldLabel>
              <Select
                items={targetEvents.map((e) => ({ value: e.id, label: eventLabel(e) }))}
                value={eventId}
                onValueChange={changeEvent}
                disabled={pending}
              >
                <SelectTrigger id="apply-event" className="w-full min-w-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {targetEvents.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {eventLabel(e)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                The plan’s last week is the week of the event. Workouts after it are left out.
              </FieldDescription>
            </Field>

            {tooLong && (
              <div
                data-testid="apply-too-long"
                className="border-destructive/40 bg-destructive/10 dark:bg-destructive/20 flex flex-col gap-2 rounded-lg border p-3 text-sm"
              >
                <p role="alert" className="font-medium">
                  {tooLong.message}
                </p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    checked={startThisWeek}
                    onChange={(e) => changeStartThisWeek(e.target.checked)}
                    disabled={pending}
                    className="accent-brand focus-visible:ring-ring/50 mt-0.5 size-4 shrink-0 cursor-pointer rounded outline-none focus-visible:ring-3 dark:scheme-dark"
                  />
                  <span>
                    Start this Monday instead, leaving out the first{" "}
                    {plural(tooLong.weeksShort, "week")} of the plan.
                  </span>
                </label>
              </div>
            )}

            {event && (!tooLong || startThisWeek) && (
              <div className="bg-muted flex flex-col gap-2 rounded-lg p-3 text-sm">
                {eventLoaded && (
                  <dl aria-label="Preview" className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                    <dt className="text-muted-foreground">From</dt>
                    <dd data-testid="apply-from">{long(eventLoaded.from)}</dd>
                    <dt className="text-muted-foreground">To</dt>
                    <dd data-testid="apply-to">
                      {long(eventLoaded.to)}, {event.name}
                    </dd>
                    <dt className="text-muted-foreground">Adds</dt>
                    <dd data-testid="apply-count">
                      {plural(eventLoaded.toAdd, "workout")} over{" "}
                      {plural(eventLoaded.weeks, "week")}
                    </dd>
                  </dl>
                )}
                <div aria-live="polite" className="flex flex-col gap-1 empty:hidden">
                  {!eventPreview && <Checking calendar={calendar} />}
                  {eventPreview && !eventPreview.ok && (
                    <p className="text-destructive">{eventPreview.message}</p>
                  )}
                  {eventLoaded && eventLoaded.afterEvent > 0 && (
                    <p data-testid="apply-after-event" className="flex items-start gap-1.5">
                      <Flag className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {plural(eventLoaded.afterEvent, "workout")} after{" "}
                      {event.kind === "race" ? "race day" : "the event"}{" "}
                      {eventLoaded.afterEvent === 1 ? "is" : "are"} left out.
                    </p>
                  )}
                  {eventLoaded && eventLoaded.beforeStart > 0 && (
                    <p data-testid="apply-before-start" className="flex items-start gap-1.5">
                      <CalendarX2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      {plural(eventLoaded.beforeStart, "workout")} in the plan’s first weeks{" "}
                      {eventLoaded.beforeStart === 1 ? "is" : "are"} left out.
                    </p>
                  )}
                  {eventLoaded && <MatchLines calendar={calendar} {...eventLoaded} />}
                </div>
              </div>
            )}
          </>
        )}

        {nothingToAdd && (
          <p data-testid="apply-nothing" className="text-sm font-medium">
            Every workout in this plan is already on {calendar} for these weeks.{" "}
            {placement === "event" ? "Pick a different event." : "Pick a different start date."}
          </p>
        )}

        {result && !result.ok && (
          <p role="alert" className="text-destructive text-sm">
            {result.message}
          </p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" onClick={confirm} disabled={pending || !canApply}>
          <CalendarPlus data-icon="inline-start" />
          {pending
            ? "Adding…"
            : nothingToAdd
              ? "Nothing to add"
              : placement === "event" && !eventLoaded
                ? "Add workouts"
                : `Add ${plural(toAdd, "workout")}`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** "Berlin Marathon · Sun 27 Sep 2026". */
const eventLabel = (e: EventOption) => `${e.name} · ${long(e.date)}`;

function Checking({ calendar }: { calendar: string }) {
  return (
    <p className="text-muted-foreground flex items-center gap-1.5">
      <Loader2 className="size-3.5 animate-spin" aria-hidden />
      Checking {calendar}…
    </p>
  );
}

/** What the duplicate check found: plan workouts skipped, other workouts kept. */
function MatchLines({
  calendar,
  skipped,
  untouched,
}: {
  calendar: string;
  skipped: number;
  untouched: number;
}) {
  return (
    <>
      {skipped > 0 && (
        <p data-testid="apply-skipped" className="flex items-start gap-1.5">
          <CalendarX2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {skipped} already on {calendar} will be skipped.
        </p>
      )}
      {untouched > 0 && (
        <p data-testid="apply-untouched" className="text-muted-foreground">
          {plural(untouched, "other workout")} in these weeks {untouched === 1 ? "stays" : "stay"}{" "}
          as {untouched === 1 ? "it is" : "they are"}.
        </p>
      )}
    </>
  );
}
