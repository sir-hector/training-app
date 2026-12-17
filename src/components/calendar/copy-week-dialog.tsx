"use client";

import { useState, useTransition } from "react";
import { format, parseISO } from "date-fns";
import { CopyPlus } from "lucide-react";
import { copyWeek } from "@/app/app/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { addDays, isIsoDate, snapToMonday } from "@/lib/plan-dates";
import { COPY_WEEK_MAX_WEEKS, copyWeekTargets } from "@/lib/workout-copies";
import { useCalendar } from "./calendar-context";

/** One Monday–Sunday row of the month grid and how many workouts it holds. */
export type CopyableWeek = { monday: string; count: number };

type Props = {
  /** The weeks the grid shows, in order. */
  weeks: CopyableWeek[];
  /** The week selected when the dialog opens. */
  defaultMonday: string;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const short = (iso: string) => format(parseISO(iso), "d MMM");
const weekLabel = (monday: string) => `${short(monday)} – ${short(addDays(monday, 6))}`;

/**
 * "Copy week": copy every workout of one of the grid's weeks to a later
 * (or earlier) week, or to each of the next N weeks. Shows how many
 * workouts it will create before confirming.
 */
export function CopyWeekDialog({ weeks, defaultMonday }: Props) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          setSession((n) => n + 1);
          setOpen(true);
        }}
      >
        <CopyPlus data-icon="inline-start" />
        Copy week
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-md">
          {/* Remount per opening so the form starts fresh. */}
          <CopyWeekBody
            key={session}
            weeks={weeks}
            defaultMonday={defaultMonday}
            onClose={() => setOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

function CopyWeekBody({ weeks, defaultMonday, onClose }: Props & { onClose: () => void }) {
  const calendar = useCalendar();
  const [source, setSource] = useState(defaultMonday);
  const [target, setTarget] = useState(() => addDays(defaultMonday, 7));
  const [count, setCount] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const sourceCount = weeks.find((w) => w.monday === source)?.count ?? 0;
  const targetMonday = isIsoDate(target) ? snapToMonday(target) : null;
  const weekCount = Number(count);
  const checked = targetMonday ? copyWeekTargets(source, targetMonday, weekCount) : null;
  const toCreate = checked?.ok ? sourceCount * checked.targetMondays.length : 0;
  const problem =
    sourceCount === 0
      ? "That week has no workouts."
      : !checked
        ? "Pick a week to copy to."
        : checked.ok
          ? null
          : checked.message;

  const changeSource = (value: string | null) => {
    if (!value) return;
    // Keep the target one week on from the source until the user picks one.
    if (target === addDays(source, 7)) setTarget(addDays(value, 7));
    setSource(value);
  };

  const confirm = () => {
    if (!checked?.ok || !targetMonday) return;
    setError(null);
    start(async () => {
      const result = await copyWeek(source, targetMonday, weekCount, calendar.ownerId);
      if (result.ok) onClose();
      else setError(result.message);
    });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>Copy week</DialogTitle>
        <DialogDescription>
          Copies every workout of a Monday–Sunday week to the same weekdays of other weeks, as
          planned workouts without feedback or comments.
        </DialogDescription>
      </DialogHeader>

      <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-0.5">
        <Field>
          <FieldLabel htmlFor="copy-week-source">Week to copy</FieldLabel>
          <Select
            items={weeks.map((w) => ({
              value: w.monday,
              label: `${weekLabel(w.monday)} · ${plural(w.count, "workout")}`,
            }))}
            value={source}
            onValueChange={changeSource}
            disabled={pending}
          >
            <SelectTrigger id="copy-week-source" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {weeks.map((w) => (
                <SelectItem key={w.monday} value={w.monday}>
                  {`${weekLabel(w.monday)} · ${plural(w.count, "workout")}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel htmlFor="copy-week-target">Copy to the week of</FieldLabel>
          <input
            id="copy-week-target"
            type="date"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            required
            aria-invalid={!targetMonday}
            disabled={pending}
            className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 dark:scheme-dark"
          />
          {targetMonday && (
            <FieldDescription>
              Week of {format(parseISO(targetMonday), "EEE d MMM yyyy")}.
            </FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="copy-week-count">Number of weeks</FieldLabel>
          <Input
            id="copy-week-count"
            type="number"
            inputMode="numeric"
            min={1}
            max={COPY_WEEK_MAX_WEEKS}
            step={1}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            disabled={pending}
          />
          <FieldDescription>
            That week and each following week, up to {COPY_WEEK_MAX_WEEKS}.
          </FieldDescription>
        </Field>

        <p
          aria-live="polite"
          data-testid="copy-week-summary"
          className={problem ? "text-destructive text-sm" : "bg-muted rounded-lg p-3 text-sm"}
        >
          {problem ??
            `Creates ${plural(toCreate, "workout")} over ${plural(weekCount, "week")}. Each copy is a separate workout.`}
        </p>

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="button" onClick={confirm} disabled={pending || problem !== null}>
          <CopyPlus data-icon="inline-start" />
          {pending ? "Copying…" : `Create ${plural(toCreate, "workout")}`}
        </Button>
      </DialogFooter>
    </>
  );
}
