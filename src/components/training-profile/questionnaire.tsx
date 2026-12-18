"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { format, parseISO } from "date-fns";
import { ArrowLeft, ArrowRight, Check, Minus, Plus, Trash2 } from "lucide-react";
import { saveTrainingProfile, skipTrainingProfile } from "@/app/app/training-profile/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { GoalEvent } from "@/lib/training-profile";
import {
  draftFromProfile,
  profileInput,
  validateSection,
  type ProfileDraft,
  type ProfileSection,
} from "@/lib/training-profile/form";
import {
  EQUIPMENT,
  EQUIPMENT_LABEL,
  EXPERIENCE_LABEL,
  EXPERIENCE_LEVELS,
  GOAL_KINDS,
  GOAL_KIND_LABEL,
  PROFILE_LIMITS,
  RACE_DISTANCES,
  RACE_DISTANCE_LABEL,
  SPORTS,
  SPORT_LABEL,
  WEEKDAY_LABEL,
  maxSessions,
  totalSessions,
  type TrainingProfile,
} from "@/lib/training-profile/schema";
import { cn } from "@/lib/utils";

const STEPS: { title: string; description: string; section: ProfileSection }[] = [
  { title: "Your goal", description: "What are you training for?", section: "goal" },
  {
    title: "Where you are now",
    description: "Your experience, and your running if you run. Leave out what doesn't apply.",
    section: "current",
  },
  {
    title: "Strength and limitations",
    description: "Optional: a rough idea of your current lifts, and anything to be careful with.",
    section: "current",
  },
  {
    title: "When you can train",
    description: "The days you can train and how many sessions a week you want.",
    section: "availability",
  },
];

/** Which step shows the field at a dotted error path, to jump back to it. */
function stepOf(path: string): number {
  if (path.startsWith("goal")) return 0;
  if (path.startsWith("current.lifts") || path.startsWith("current.limitations")) return 2;
  if (path.startsWith("current")) return 1;
  return 3;
}

type Props = {
  profile: TrainingProfile | null;
  /** The user's events a race goal can link to. */
  events: GoalEvent[];
  /** Where to go when finished, skipped or cancelled. */
  returnTo: string;
  /** Whether the questionnaire was finished before: then leaving it is "Cancel", not "Skip". */
  completed: boolean;
};

const fieldClass = "flex flex-col gap-1.5";
const labelClass = "text-sm font-medium";
const hintClass = "text-muted-foreground text-xs";

function ErrorText({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-destructive text-sm">
      {message}
    </p>
  );
}

/** Radio buttons as cards: a native radio inside each, so it's a real radio group. */
function Choices<T extends string>({
  name,
  legend,
  options,
  labels,
  value,
  onChange,
  error,
  columns = "sm:grid-cols-2",
}: {
  name: string;
  legend: string;
  options: readonly T[];
  labels: Record<T, string>;
  value: T | "";
  onChange: (v: T) => void;
  error?: string;
  columns?: string;
}) {
  const errorId = `${name}-error`;
  return (
    <fieldset className={fieldClass} aria-describedby={error ? errorId : undefined}>
      <legend className={cn(labelClass, "mb-1.5")}>{legend}</legend>
      <div className={cn("grid grid-cols-1 gap-2", columns)}>
        {options.map((option) => (
          <label
            key={option}
            className="has-checked:border-primary has-checked:bg-primary/5 dark:has-checked:bg-primary/15 has-focus-visible:ring-ring/50 hover:bg-muted/50 flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors has-focus-visible:ring-3"
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={value === option}
              onChange={() => onChange(option)}
              className="accent-primary size-4 shrink-0 outline-none"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{labels[option]}</span>
          </label>
        ))}
      </div>
      <ErrorText id={errorId} message={error} />
    </fieldset>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  onChange,
  error,
  className,
  ...rest
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  className?: string;
} & Omit<React.ComponentProps<"input">, "value" | "onChange" | "id">) {
  const errorId = `${id}-error`;
  return (
    <div className={cn(fieldClass, className)}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        autoComplete="off"
        {...rest}
      />
      {hint && <p className={hintClass}>{hint}</p>}
      <ErrorText id={errorId} message={error} />
    </div>
  );
}

/** −/+ around a count, for sessions per week. */
function Stepper({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const { min, max } = PROFILE_LIMITS.sessionsPerSport;
  const noun = label.toLowerCase();
  return (
    <div
      role="group"
      aria-label={`${label} sessions per week`}
      className="flex items-center justify-between gap-3 py-1"
    >
      <span className="text-sm font-medium">{label}</span>
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`Fewer ${noun} sessions`}
          disabled={value <= min}
          onClick={() => onChange(value - 1)}
        >
          <Minus aria-hidden />
        </Button>
        <output aria-live="polite" className="w-8 text-center text-sm font-semibold tabular-nums">
          {value}
        </output>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`More ${noun} sessions`}
          disabled={value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/**
 * The training profile questionnaire: four short steps, each checked with
 * the same schema the server saves with before moving on. It can be left at
 * any point; nothing is saved until "Finish".
 */
export function Questionnaire({ profile, events, returnTo, completed }: Props) {
  const router = useRouter();
  const [draft, setDraft] = useState<ProfileDraft>(() => draftFromProfile(profile));
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  // Move focus to the new step's heading, so screen readers hear where they are.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  const update = <S extends keyof ProfileDraft>(
    section: S,
    patch: Partial<ProfileDraft[S]>,
  ): void => setDraft((d) => ({ ...d, [section]: { ...d[section], ...patch } }));

  const { goal, current, availability } = draft;
  const current_ = STEPS[step];
  const last = step === STEPS.length - 1;
  const err = (path: string) => errors[path];

  /** Errors of the current step only: a later step's untouched fields don't block it. */
  const stepErrors = (): Record<string, string> =>
    Object.fromEntries(
      Object.entries(validateSection(draft, current_.section)).filter(
        ([path]) => stepOf(path) <= step,
      ),
    );

  const next = () => {
    const found = stepErrors();
    setErrors(found);
    setMessage(null);
    if (Object.keys(found).length > 0) return;
    if (!last) {
      setStep(step + 1);
      return;
    }
    start(async () => {
      const result = await saveTrainingProfile(profileInput(draft));
      if (result.ok) {
        router.push(returnTo);
        return;
      }
      setMessage(result.message);
      if (result.fieldErrors) {
        setErrors(result.fieldErrors);
        const first = Object.keys(result.fieldErrors)[0];
        if (first !== undefined) setStep(stepOf(first));
      }
    });
  };

  const back = () => {
    setErrors({});
    setMessage(null);
    setStep(step - 1);
  };

  const leave = () => {
    start(async () => {
      if (!completed) await skipTrainingProfile();
      router.push(returnTo);
    });
  };

  const total = totalSessions(availability.sessions);
  const pickedDays = availability.days.filter((d) => d.selected).length;
  const fit = maxSessions(pickedDays, availability.twoPerDay);
  const eventItems = events.map((e) => ({
    value: e.id,
    label: `${e.name} · ${format(parseISO(e.date), "d MMM yyyy")}`,
  }));
  const distanceItems = RACE_DISTANCES.map((d) => ({ value: d, label: RACE_DISTANCE_LABEL[d] }));

  return (
    <form
      className="bg-card flex flex-col gap-5 rounded-xl border p-3 sm:p-6"
      aria-labelledby="questionnaire-step"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        next();
      }}
    >
      <div className="flex flex-col gap-2">
        <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          Step {step + 1} of {STEPS.length}
        </p>
        <div
          className="bg-muted flex h-1.5 overflow-hidden rounded-full"
          role="progressbar"
          aria-label="Questionnaire progress"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={step + 1}
        >
          <div
            className="bg-primary rounded-full transition-[width]"
            style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
          />
        </div>
        <h2
          id="questionnaire-step"
          ref={headingRef}
          tabIndex={-1}
          className="font-heading text-xl font-semibold outline-none"
        >
          {current_.title}
        </h2>
        <p className="text-muted-foreground text-sm">{current_.description}</p>
      </div>

      {step === 0 && (
        <div className="flex flex-col gap-5">
          <Choices
            name="goal-kind"
            legend="Goal"
            options={GOAL_KINDS}
            labels={GOAL_KIND_LABEL}
            value={goal.kind}
            onChange={(kind) => update("goal", { kind })}
            error={err("goal.kind")}
          />
          {goal.kind === "race" && (
            <div className={fieldClass}>
              <label htmlFor="goal-event" className={labelClass}>
                Race event (optional)
              </label>
              {events.length > 0 ? (
                <Select
                  items={[{ value: null, label: "No event" }, ...eventItems]}
                  value={goal.eventId || null}
                  onValueChange={(v) => update("goal", { eventId: (v as string | null) ?? "" })}
                >
                  <SelectTrigger
                    id="goal-event"
                    className="w-full"
                    aria-invalid={!!err("goal.eventId")}
                  >
                    <SelectValue placeholder="No event" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={null}>No event</SelectItem>
                    {eventItems.map((e) => (
                      <SelectItem key={e.value} value={e.value}>
                        {e.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p id="goal-event" className={hintClass}>
                  Add your race as an event on your calendar to link it here.
                </p>
              )}
              <ErrorText id="goal-event-error" message={err("goal.eventId")} />
            </div>
          )}
          <TextField
            id="goal-target"
            label="Target (optional)"
            placeholder={goal.kind === "strength" ? "e.g. 100 kg squat" : "e.g. sub-4h"}
            maxLength={PROFILE_LIMITS.targetMaxLength}
            value={goal.target}
            onChange={(target) => update("goal", { target })}
            error={err("goal.target")}
          />
        </div>
      )}

      {step === 1 && (
        <div className="flex flex-col gap-5">
          <Choices
            name="experience"
            legend="Experience"
            options={EXPERIENCE_LEVELS}
            labels={EXPERIENCE_LABEL}
            value={current.experience}
            onChange={(experience) => update("current", { experience })}
            error={err("current.experience")}
            columns="sm:grid-cols-3"
          />
          <fieldset className="flex flex-col gap-4">
            <legend className={cn(labelClass, "mb-1.5")}>Running (optional)</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField
                id="weekly-km"
                label="Typical km a week"
                inputMode="decimal"
                placeholder="e.g. 30"
                value={current.weeklyKm}
                onChange={(weeklyKm) => update("current", { weeklyKm })}
                error={err("current.running.weeklyKm")}
              />
              <TextField
                id="longest-run"
                label="Longest run in the last month (km)"
                inputMode="decimal"
                placeholder="e.g. 18"
                value={current.longestRunKm}
                onChange={(longestRunKm) => update("current", { longestRunKm })}
                error={err("current.running.longestRunKm")}
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className={fieldClass}>
                <label htmlFor="result-distance" className={labelClass}>
                  Recent result: distance
                </label>
                <Select
                  items={[{ value: null, label: "None" }, ...distanceItems]}
                  value={current.resultDistance || null}
                  onValueChange={(v) =>
                    update("current", {
                      resultDistance: (v ?? "") as ProfileDraft["current"]["resultDistance"],
                    })
                  }
                >
                  <SelectTrigger
                    id="result-distance"
                    className="w-full"
                    aria-invalid={!!err("current.running.recentResult.distance")}
                  >
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={null}>None</SelectItem>
                    {distanceItems.map((d) => (
                      <SelectItem key={d.value} value={d.value}>
                        {d.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <ErrorText
                  id="result-distance-error"
                  message={err("current.running.recentResult.distance")}
                />
              </div>
              <TextField
                id="result-time"
                label="Recent result: time"
                hint="h:mm:ss or mm:ss"
                inputMode="numeric"
                placeholder="e.g. 52:30"
                value={current.resultTime}
                onChange={(resultTime) => update("current", { resultTime })}
                error={err("current.running.recentResult.timeSeconds")}
              />
            </div>
          </fieldset>
        </div>
      )}

      {step === 2 && (
        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className={cn(labelClass, "mb-1.5")}>Strength (optional)</legend>
            <p className={hintClass}>
              Up to {PROFILE_LIMITS.maxLifts} lifts: your rough current best, with its reps.
            </p>
            {current.lifts.length > 0 && (
              <ul className="flex flex-col gap-2" aria-label="Lifts">
                {current.lifts.map((lift, i) => {
                  const set = (patch: Partial<typeof lift>) =>
                    update("current", {
                      lifts: current.lifts.map((l, j) => (j === i ? { ...l, ...patch } : l)),
                    });
                  const n = i + 1;
                  const liftErrors = [
                    err(`current.lifts.${i}.name`),
                    err(`current.lifts.${i}.kg`),
                    err(`current.lifts.${i}.reps`),
                  ].filter(Boolean);
                  return (
                    <li key={i} className="flex flex-col gap-1">
                      <div className="grid grid-cols-[minmax(0,1fr)_4.5rem_3.75rem_auto] items-end gap-2">
                        <div className={fieldClass}>
                          <label htmlFor={`lift-${i}-name`} className={hintClass}>
                            Lift {n}
                          </label>
                          <Input
                            id={`lift-${i}-name`}
                            aria-label={`Lift ${n} name`}
                            placeholder="e.g. Squat"
                            maxLength={PROFILE_LIMITS.liftNameMaxLength}
                            value={lift.name}
                            onChange={(e) => set({ name: e.target.value })}
                            aria-invalid={!!err(`current.lifts.${i}.name`)}
                          />
                        </div>
                        <div className={fieldClass}>
                          <label htmlFor={`lift-${i}-kg`} className={hintClass}>
                            kg
                          </label>
                          <Input
                            id={`lift-${i}-kg`}
                            aria-label={`Lift ${n} kg`}
                            inputMode="decimal"
                            value={lift.kg}
                            onChange={(e) => set({ kg: e.target.value })}
                            aria-invalid={!!err(`current.lifts.${i}.kg`)}
                          />
                        </div>
                        <div className={fieldClass}>
                          <label htmlFor={`lift-${i}-reps`} className={hintClass}>
                            Reps
                          </label>
                          <Input
                            id={`lift-${i}-reps`}
                            aria-label={`Lift ${n} reps`}
                            inputMode="numeric"
                            value={lift.reps}
                            onChange={(e) => set({ reps: e.target.value })}
                            aria-invalid={!!err(`current.lifts.${i}.reps`)}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove lift ${n}`}
                          onClick={() =>
                            update("current", {
                              lifts: current.lifts.filter((_, j) => j !== i),
                            })
                          }
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                      {liftErrors.length > 0 && (
                        <p role="alert" className="text-destructive text-sm">
                          {liftErrors.join(" · ")}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <ErrorText id="lifts-error" message={err("current.lifts")} />
            {current.lifts.length < PROFILE_LIMITS.maxLifts && (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() =>
                  update("current", {
                    lifts: [...current.lifts, { name: "", kg: "", reps: "" }],
                  })
                }
              >
                <Plus data-icon="inline-start" aria-hidden />
                Add lift
              </Button>
            )}
          </fieldset>
          <div className={fieldClass}>
            <label htmlFor="limitations" className={labelClass}>
              Limitations (optional)
            </label>
            <Textarea
              id="limitations"
              rows={3}
              maxLength={PROFILE_LIMITS.limitationsMaxLength}
              placeholder="Injuries or anything else to be careful with"
              value={current.limitations}
              onChange={(e) => update("current", { limitations: e.target.value })}
              aria-invalid={!!err("current.limitations")}
            />
            <ErrorText id="limitations-error" message={err("current.limitations")} />
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="flex flex-col gap-5">
          <fieldset className="flex flex-col gap-2">
            <legend className={cn(labelClass, "mb-1.5")}>Days you can train</legend>
            <p className={hintClass}>Optionally, the longest session each day allows.</p>
            <ul className="divide-y rounded-lg border">
              {availability.days.map((day, weekday) => {
                const name = WEEKDAY_LABEL[weekday];
                const setDay = (patch: Partial<typeof day>) =>
                  update("availability", {
                    days: availability.days.map((d, j) => (j === weekday ? { ...d, ...patch } : d)),
                  });
                const minutesError = err(
                  `availability.days.${
                    availability.days.slice(0, weekday).filter((d) => d.selected).length
                  }.maxMinutes`,
                );
                return (
                  <li key={weekday} className="flex flex-col gap-1 px-3 py-2">
                    <div className="flex min-h-8 items-center justify-between gap-3">
                      <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                        <input
                          type="checkbox"
                          checked={day.selected}
                          onChange={(e) => setDay({ selected: e.target.checked })}
                          className="accent-primary size-4"
                        />
                        {name}
                      </label>
                      {day.selected && (
                        <div className="flex items-center gap-1.5">
                          <Input
                            aria-label={`${name}: longest session in minutes (optional)`}
                            inputMode="numeric"
                            placeholder="Any"
                            className="w-16 text-right"
                            value={day.maxMinutes}
                            onChange={(e) => setDay({ maxMinutes: e.target.value })}
                            aria-invalid={!!(day.selected && minutesError)}
                          />
                          <span className={hintClass}>min</span>
                        </div>
                      )}
                    </div>
                    {day.selected && minutesError && (
                      <p role="alert" className="text-destructive text-sm">
                        {minutesError}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
            <ErrorText id="days-error" message={err("availability.days")} />
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className={cn(labelClass, "mb-1.5")}>Sessions per week</legend>
            <div className="divide-y rounded-lg border px-3">
              {SPORTS.map((sport) => (
                <Stepper
                  key={sport}
                  label={SPORT_LABEL[sport]}
                  value={availability.sessions[sport]}
                  onChange={(v) =>
                    update("availability", {
                      sessions: { ...availability.sessions, [sport]: v },
                    })
                  }
                />
              ))}
            </div>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={availability.twoPerDay}
                onChange={(e) => update("availability", { twoPerDay: e.target.checked })}
                className="accent-primary size-4"
              />
              Two sessions a day is fine
            </label>
            <p
              data-slot="sessions-fit"
              className={cn(hintClass, total > fit && pickedDays > 0 && "text-destructive")}
            >
              {total} {total === 1 ? "session" : "sessions"} a week
              {pickedDays > 0 &&
                ` · ${fit} fit on ${pickedDays} ${pickedDays === 1 ? "day" : "days"}`}
            </p>
            <ErrorText id="sessions-error" message={err("availability.sessions")} />
          </fieldset>

          <Choices
            name="equipment"
            legend="Equipment"
            options={EQUIPMENT}
            labels={EQUIPMENT_LABEL}
            value={availability.equipment}
            onChange={(equipment) => update("availability", { equipment })}
            error={err("availability.equipment")}
            columns="sm:grid-cols-3"
          />
        </div>
      )}

      {message && (
        <p role="alert" className="text-destructive text-sm">
          {message}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
        <Button type="button" variant="ghost" onClick={leave} disabled={pending}>
          {completed ? "Cancel" : "Skip for now"}
        </Button>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          {step > 0 && (
            <Button type="button" variant="outline" onClick={back} disabled={pending}>
              <ArrowLeft data-icon="inline-start" aria-hidden />
              Back
            </Button>
          )}
          <Button type="submit" disabled={pending}>
            {last ? (
              <>
                <Check data-icon="inline-start" aria-hidden />
                {pending ? "Saving…" : "Finish"}
              </>
            ) : (
              <>
                Next
                <ArrowRight data-icon="inline-end" aria-hidden />
              </>
            )}
          </Button>
        </div>
      </div>
    </form>
  );
}
