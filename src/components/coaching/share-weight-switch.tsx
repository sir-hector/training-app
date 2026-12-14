"use client";

import { useId, useOptimistic, useState, useTransition } from "react";
import { setShareWeight } from "@/app/app/settings/actions";
import { Switch } from "@/components/ui/switch";

type Props = {
  relationshipId: string;
  trainerName: string;
  /** The saved value. */
  shared: boolean;
};

/**
 * "Share body weight with {trainer}": the student's switch on the Settings
 * page. Flips at once, saves in the background, and snaps back with a
 * message if the save fails.
 */
export function ShareWeightSwitch({ relationshipId, trainerName, shared }: Props) {
  const id = useId();
  const [pending, start] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(shared);
  const [error, setError] = useState<string | null>(null);

  const change = (value: boolean) => {
    setError(null);
    start(async () => {
      setOptimistic(value);
      const result = await setShareWeight(relationshipId, value);
      if (!result.ok) setError(result.message);
    });
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="flex flex-col gap-0.5 text-sm">
          <span className="font-medium">Share body weight with {trainerName}</span>
          <span className="text-muted-foreground text-xs sm:text-sm">
            {optimistic
              ? "They see your weight chart on your stats."
              : "Sleep, energy and soreness are shared; your weight stays private."}
          </span>
        </label>
        <Switch
          id={id}
          checked={optimistic}
          onCheckedChange={change}
          disabled={pending}
          data-slot="share-weight"
        />
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
