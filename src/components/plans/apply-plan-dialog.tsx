"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { CalendarCheck, CalendarPlus, CalendarX2, Loader2 } from "lucide-react";
import {
  applyPlan,
  previewApplyPlan,
  type ApplyPlanPreview,
  type ApplyPlanResult,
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
import { isIsoDate, nextMondayOnOrAfter, planDateRange, snapToMonday } from "@/lib/plan-dates";
import { cn } from "@/lib/utils";

/** A student the plan can be applied to, with the name shown in the UI. */
export type StudentOption = { id: string; name: string };

type Props = {
  planId: string;
  planName: string;
  weeks: number;
  workoutCount: number;
  /** Server's "today", "YYYY-MM-DD"; the default start is the next Monday. */
  todayIso: string;
  /** The user's active students; the "Whose calendar" select only shows when there are any. */
  students?: StudentOption[];
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const long = (iso: string) => format(parseISO(iso), "EEE d MMM yyyy");

/** The select's value for the user's own calendar (user ids never collide with it). */
const ME = "me";

/** Pick a start (snapped to its week's Monday), preview, confirm. */
export function ApplyPlanDialog({
  planId,
  planName,
  weeks,
  workoutCount,
  todayIso,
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

const PREVIEW_FAILED: ApplyPlanPreview = { ok: false, message: "Preview unavailable." };

function ApplyBody({
  planId,
  planName,
  weeks,
  workoutCount,
  todayIso,
  students = [],
  onClose,
}: Props & { onClose: () => void }) {
  const [date, setDate] = useState(() => nextMondayOnOrAfter(todayIso));
  const [targetId, setTargetId] = useState(ME);
  const student = students.find((s) => s.id === targetId) ?? null;
  // Who the workouts land with; undefined means the caller's own calendar.
  const targetUserId = student?.id;
  const calendar = student ? `${student.name}’s calendar` : "your calendar";
  const [previews, setPreviews] = useState<Previews>({});
  const [result, setResult] = useState<ApplyPlanResult | null>(null);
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

  // The initial start date; later ones are requested from the change handlers.
  const initialStart = useRef(start);
  useEffect(() => {
    if (initialStart.current) requestPreview(undefined, initialStart.current);
  }, [requestPreview]);

  const changeDate = (value: string) => {
    setDate(value);
    if (isIsoDate(value)) requestPreview(targetUserId, snapToMonday(value));
  };

  const changeTarget = (value: string | null) => {
    const next = value ?? ME;
    setTargetId(next);
    if (start) requestPreview(next === ME ? undefined : next, start);
  };

  const preview = start ? previews[`${targetUserId ?? ME}:${start}`] : undefined;
  const loaded = preview?.ok ? preview : null;
  // If the preview fails, fall back to the plan's own count and let the
  // server skip duplicates anyway.
  const toAdd = loaded ? loaded.toAdd : workoutCount;
  const nothingToAdd = loaded !== null && loaded.toAdd === 0;

  const confirm = () => {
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
            Open {format(parseISO(done.from), "MMMM yyyy")}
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
        <Field>
          <FieldLabel htmlFor="apply-start">Start date</FieldLabel>
          <input
            id="apply-start"
            type="date"
            value={date}
            onChange={(e) => changeDate(e.target.value)}
            required
            aria-invalid={!valid}
            className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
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
              {!preview && (
                <p className="text-muted-foreground flex items-center gap-1.5">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  Checking {calendar}…
                </p>
              )}
              {preview && !preview.ok && (
                <p className="text-muted-foreground">
                  Couldn’t check {calendar}. Workouts already there are still skipped.
                </p>
              )}
              {loaded && loaded.skipped > 0 && (
                <p data-testid="apply-skipped" className="flex items-start gap-1.5">
                  <CalendarX2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {loaded.skipped} already on {calendar} will be skipped.
                </p>
              )}
              {loaded && loaded.untouched > 0 && (
                <p data-testid="apply-untouched" className="text-muted-foreground">
                  {plural(loaded.untouched, "other workout")} in these weeks{" "}
                  {loaded.untouched === 1 ? "stays" : "stay"} as{" "}
                  {loaded.untouched === 1 ? "it is" : "they are"}.
                </p>
              )}
            </div>
          </div>
        ) : (
          <p className="text-destructive text-sm">Pick a valid date.</p>
        )}

        {nothingToAdd && (
          <p data-testid="apply-nothing" className="text-sm font-medium">
            Every workout in this plan is already on {calendar} for these weeks. Pick a different
            start date.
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
        <Button type="button" onClick={confirm} disabled={pending || !start || nothingToAdd}>
          <CalendarPlus data-icon="inline-start" />
          {pending
            ? "Adding…"
            : nothingToAdd
              ? "Nothing to add"
              : `Add ${plural(toAdd, "workout")}`}
        </Button>
      </DialogFooter>
    </>
  );
}
