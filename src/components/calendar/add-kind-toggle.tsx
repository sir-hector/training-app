"use client";

import { Dumbbell, Flag } from "lucide-react";
import { cn } from "@/lib/utils";

export type AddKind = "workout" | "event";

const OPTIONS: { value: AddKind; label: string; icon: typeof Flag }[] = [
  { value: "workout", label: "Workout", icon: Dumbbell },
  { value: "event", label: "Event", icon: Flag },
];

/**
 * "Workout / Event" at the top of a day's add dialog. Only the calendar's
 * owner sees it: a trainer adds workouts, never events.
 */
export function AddKindToggle({
  value,
  onChange,
  disabled,
}: {
  value: AddKind;
  onChange: (next: AddKind) => void;
  disabled?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="What to add"
      data-slot="add-kind-toggle"
      className="bg-muted inline-flex self-start rounded-lg p-0.5"
    >
      {OPTIONS.map(({ value: option, label, icon: Icon }) => {
        const pressed = option === value;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={pressed}
            disabled={disabled}
            onClick={() => {
              if (!pressed) onChange(option);
            }}
            className={cn(
              "focus-visible:ring-ring/50 inline-flex h-7 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors outline-none focus-visible:ring-3 disabled:opacity-50",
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
  );
}
