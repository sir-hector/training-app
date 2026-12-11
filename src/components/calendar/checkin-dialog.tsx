"use client";

import { useActionState, useId, useRef, useState, useTransition } from "react";
import { format, parseISO } from "date-fns";
import { Save, Trash2 } from "lucide-react";
import { deleteCheckin, getCheckin, saveCheckin, type SaveCheckinState } from "@/app/app/actions";
import { CHECKIN_WEIGHT_MAX_KG, CHECKIN_WEIGHT_MIN_KG, type DailyCheckin } from "@/db/schema";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  CHECKIN_SCALES,
  EMPTY_CHECKIN,
  SCALE_LABELS,
  SCALE_META,
  SCALE_VALUES,
  type CheckinScaleKey,
} from "@/lib/checkin-form";
import type { CheckinScale, CheckinValues } from "@/lib/checkins-repo";
import { cn } from "@/lib/utils";

const idleState: SaveCheckinState = { status: "idle" };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function valuesOf(checkin: DailyCheckin | null): CheckinValues {
  if (!checkin) return EMPTY_CHECKIN;
  return {
    weightKg: checkin.weightKg,
    sleep: checkin.sleep as CheckinScale | null,
    energy: checkin.energy as CheckinScale | null,
    soreness: checkin.soreness as CheckinScale | null,
  };
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "YYYY-MM-DD" in the user's timezone: the latest day that can be recorded. */
  today: string;
  /** Day the dialog opens on. */
  initialDate: string;
  /** That day's existing check-in, if any (prefills the form). */
  initial: DailyCheckin | null;
};

/**
 * Record or edit a daily check-in. The date can be changed to any past day;
 * doing so loads that day's values. The parent remounts this per opening
 * (via `key`), so form state never leaks between openings.
 */
export function CheckinDialog({ open, onOpenChange, today, initialDate, initial }: Props) {
  const id = useId();
  const [date, setDate] = useState(initialDate);
  const [existing, setExisting] = useState<DailyCheckin | null>(initial);
  const [values, setValues] = useState<CheckinValues>(() => valuesOf(initial));
  const [weightText, setWeightText] = useState(initial?.weightKg?.toString() ?? "");

  // Changing the date fetches that day's check-in. Responses can overtake
  // each other on a slow network; only the latest request may apply.
  const requestRef = useRef(0);
  const [loading, startLoad] = useTransition();
  const [loadError, setLoadError] = useState<string | null>(null);
  const changeDate = (next: string) => {
    setDate(next);
    if (!ISO_DATE.test(next) || next > today) return;
    const request = ++requestRef.current;
    setLoadError(null);
    startLoad(async () => {
      const result = await getCheckin(next);
      if (request !== requestRef.current) return;
      if (!result.ok) {
        setLoadError(result.message);
        return;
      }
      setExisting(result.checkin);
      setValues(valuesOf(result.checkin));
      setWeightText(result.checkin?.weightKg?.toString() ?? "");
    });
  };

  const [state, formAction, pending] = useActionState(
    async (prev: SaveCheckinState, formData: FormData) => {
      const result = await saveCheckin(prev, formData);
      if (result.status === "success") onOpenChange(false);
      return result;
    },
    idleState,
  );

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const confirmDelete = () => {
    setDeleteError(null);
    startDelete(async () => {
      const result = await deleteCheckin(date);
      if (result.ok) {
        setConfirmOpen(false);
        onOpenChange(false);
      } else {
        setDeleteError(result.message);
      }
    });
  };

  const setScale = (key: CheckinScaleKey, value: CheckinScale | null) =>
    setValues((v) => ({ ...v, [key]: value }));

  const errors = state.status === "error" ? state.fieldErrors : undefined;
  const busy = pending || deleting || loading;
  const validDate = ISO_DATE.test(date);
  const displayDate = validDate ? format(parseISO(date), "EEEE, d MMMM yyyy") : "Pick a date";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] transition-[scale,opacity] data-[nested-dialog-open]:scale-95 data-[nested-dialog-open]:opacity-40 sm:max-w-md">
        <form action={formAction} className="contents" aria-busy={loading || undefined}>
          {CHECKIN_SCALES.map((key) => (
            <input key={key} type="hidden" name={key} value={values[key] ?? ""} />
          ))}
          <DialogHeader>
            <DialogTitle>{existing ? "Edit check-in" : "Check in"}</DialogTitle>
            <DialogDescription>
              {displayDate}
              {date === today && " · today"}
            </DialogDescription>
          </DialogHeader>

          <div className="-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-0.5">
            <FieldGroup>
              <Field data-invalid={errors?.date ? true : undefined}>
                <FieldLabel htmlFor={`${id}-date`}>Date</FieldLabel>
                <input
                  id={`${id}-date`}
                  name="date"
                  type="date"
                  required
                  max={today}
                  value={date}
                  onChange={(e) => changeDate(e.target.value)}
                  aria-invalid={!!errors?.date}
                  className="border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30 h-8 w-full rounded-lg border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-3"
                />
                {errors?.date && <FieldError>{errors.date}</FieldError>}
                {loadError && <FieldError>{loadError}</FieldError>}
              </Field>

              {CHECKIN_SCALES.map((key) => (
                <ScaleField
                  key={key}
                  id={`${id}-${key}`}
                  scale={key}
                  value={values[key]}
                  onChange={(v) => setScale(key, v)}
                  disabled={busy}
                  error={errors?.[key]}
                />
              ))}

              <Field data-invalid={errors?.weightKg ? true : undefined}>
                <FieldLabel htmlFor={`${id}-weight`}>Weight (kg)</FieldLabel>
                <Input
                  id={`${id}-weight`}
                  name="weightKg"
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min={CHECKIN_WEIGHT_MIN_KG}
                  max={CHECKIN_WEIGHT_MAX_KG}
                  placeholder="Optional"
                  value={weightText}
                  onChange={(e) => setWeightText(e.target.value)}
                  disabled={busy}
                  aria-invalid={!!errors?.weightKg}
                />
                {errors?.weightKg && <FieldError>{errors.weightKg}</FieldError>}
              </Field>
            </FieldGroup>

            {state.status === "error" && (!errors || errors.form) && (
              <p role="alert" className="text-destructive text-sm">
                {errors?.form ?? state.message}
              </p>
            )}
          </div>

          <DialogFooter className="sm:justify-between">
            {existing ? (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setConfirmOpen(true)}
                disabled={busy}
              >
                <Trash2 data-icon="inline-start" />
                Remove check-in
              </Button>
            ) : (
              <span className="hidden sm:block" />
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button
                type="button"
                variant="ghost"
                onClick={() => onOpenChange(false)}
                disabled={pending || deleting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !validDate}>
                <Save data-icon="inline-start" />
                {pending ? "Saving…" : "Save check-in"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this check-in?</AlertDialogTitle>
            <AlertDialogDescription>
              {`Your check-in for ${displayDate} will be removed. This can't be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <p role="alert" className="text-destructive text-sm">
              {deleteError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmDelete} disabled={deleting}>
              {deleting ? "Removing…" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

type ScaleFieldProps = {
  id: string;
  scale: CheckinScaleKey;
  value: CheckinScale | null;
  onChange: (value: CheckinScale | null) => void;
  disabled?: boolean;
  error?: string;
};

/**
 * Five tappable, labelled buttons for one 1–5 scale, as a radiogroup. Tapping
 * the selected one again clears it (nothing is required). Arrow keys move
 * the selection like native radios.
 */
function ScaleField({ id, scale, value, onChange, disabled, error }: ScaleFieldProps) {
  const meta = SCALE_META[scale];
  const labels = SCALE_LABELS[scale];
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const delta =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (!delta) return;
    e.preventDefault();
    const next = Math.min(5, Math.max(1, (value ?? (delta > 0 ? 0 : 6)) + delta)) as CheckinScale;
    onChange(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-value="${next}"]`)?.focus();
  };
  return (
    <Field data-invalid={error ? true : undefined}>
      <div className="flex items-baseline justify-between gap-2">
        <span id={`${id}-label`} className="text-sm leading-none font-medium">
          {meta.label}
        </span>
        <span className="text-muted-foreground text-xs" aria-hidden>
          {meta.low} → {meta.high}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        onKeyDown={onKeyDown}
        className="grid grid-cols-5 gap-1"
      >
        {SCALE_VALUES.map((v, i) => {
          const checked = value === v;
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={checked}
              data-value={v}
              disabled={disabled}
              onClick={() => onChange(checked ? null : v)}
              className={cn(
                "focus-visible:border-ring focus-visible:ring-ring/50 flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-lg border px-0.5 py-1.5 text-center transition-colors outline-none focus-visible:ring-3 disabled:pointer-events-none disabled:opacity-50",
                checked
                  ? "border-brand bg-brand text-brand-foreground"
                  : "border-input bg-background hover:bg-muted dark:bg-input/30 dark:hover:bg-input/50",
              )}
            >
              <span className="text-sm font-semibold tabular-nums" aria-hidden>
                {v}
              </span>
              <span className="text-[0.65rem] leading-tight">{labels[i]}</span>
            </button>
          );
        })}
      </div>
      {error && <FieldError>{error}</FieldError>}
    </Field>
  );
}
