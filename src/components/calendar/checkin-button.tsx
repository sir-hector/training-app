"use client";

import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import type { DailyCheckin } from "@/db/schema";
import { Button } from "@/components/ui/button";
import { CheckinDialog } from "./checkin-dialog";

type Props = {
  /** "YYYY-MM-DD" in the user's timezone. */
  today: string;
  /** Today's check-in, if already recorded (prefills the dialog). */
  todaysCheckin: DailyCheckin | null;
};

/**
 * Calendar header button that opens today's check-in. Icon-only on phones
 * (the label stays as the accessible name), like the nav links beside it.
 */
export function CheckinButton({ today, todaysCheckin }: Props) {
  const [open, setOpen] = useState(false);
  // Bumped on every open so the dialog remounts with a fresh form.
  const [session, setSession] = useState(0);
  const done = todaysCheckin !== null;

  return (
    <>
      <Button
        variant="outline"
        title={done ? "Checked in today" : "Check in"}
        onClick={() => {
          setSession((n) => n + 1);
          setOpen(true);
        }}
        className="relative max-sm:px-2"
      >
        <ClipboardCheck data-icon="inline-start" aria-hidden />
        <span className="max-sm:sr-only">Check in</span>
        {done && (
          <span
            data-slot="checkin-done"
            className="bg-brand ring-background absolute top-1 right-1 size-2 rounded-full ring-2"
            aria-hidden
          />
        )}
      </Button>
      <CheckinDialog
        key={session}
        open={open}
        onOpenChange={setOpen}
        today={today}
        initialDate={today}
        initial={todaysCheckin}
      />
    </>
  );
}
