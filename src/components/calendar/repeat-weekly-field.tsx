"use client";

import { useState } from "react";
import { format, parseISO } from "date-fns";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { addDays, isIsoDate } from "@/lib/plan-dates";
import { lastRepeatDate, repeatWeeks } from "@/lib/workout-copies";

type Props = {
  /** The workout's date as the form currently has it, "YYYY-MM-DD". */
  date: string;
  /** True when saving also creates the workout itself (add, not edit). */
  includesWorkout: boolean;
  /** The server's message for the `repeatUntil` field. */
  error?: string;
  disabled?: boolean;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * "Repeat every week until {date}" for the workout dialog. Off, it sends
 * nothing; on, it sends `repeatUntil` and saving also adds a copy on the
 * same weekday every week up to that date (the server checks the limits).
 */
export function RepeatWeeklyField({ date, includesWorkout, error, disabled }: Props) {
  const [on, setOn] = useState(false);
  // Default: four weeks in all, counting the workout itself.
  const [until, setUntil] = useState(() => (isIsoDate(date) ? addDays(date, 21) : ""));
  const validDate = isIsoDate(date);
  const checked = on && validDate ? repeatWeeks(date, until) : null;
  const created = checked?.ok ? checked.weeks + (includesWorkout ? 1 : 0) : 0;
  const message = error ?? (checked && !checked.ok ? checked.message : undefined);

  return (
    <div data-slot="repeat-weekly" className="flex flex-col gap-2">
      <label className="flex items-center justify-between gap-3 text-sm font-medium">
        <span id="workout-repeat-label">Repeat weekly</span>
        <Switch
          aria-labelledby="workout-repeat-label"
          checked={on}
          onCheckedChange={setOn}
          disabled={disabled}
        />
      </label>
      {on && (
        <Field data-invalid={message ? true : undefined}>
          <FieldLabel htmlFor="workout-repeat-until">Repeat every week until</FieldLabel>
          <input
            id="workout-repeat-until"
            name="repeatUntil"
            type="date"
            required
            value={until}
            min={validDate ? addDays(date, 7) : undefined}
            max={validDate ? lastRepeatDate(date) : undefined}
            onChange={(e) => setUntil(e.target.value)}
            aria-invalid={!!message}
            disabled={disabled}
            className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3 dark:scheme-dark"
          />
          {message ? (
            <FieldError>{message}</FieldError>
          ) : (
            <FieldDescription aria-live="polite" data-testid="repeat-count">
              {checked?.ok &&
                `Creates ${plural(created, "workout")}, every ${format(parseISO(date), "EEEE")} until ${format(parseISO(until), "d MMM yyyy")}. Each copy is a separate workout.`}
            </FieldDescription>
          )}
        </Field>
      )}
    </div>
  );
}
