"use client";

import { useState, useTransition } from "react";
import { CalendarPlus, Check, Copy, ExternalLink, Power, RotateCcw } from "lucide-react";
import {
  createCalendarFeed,
  resetCalendarFeed,
  turnOffCalendarFeed,
} from "@/app/app/settings/actions";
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
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Confirm = "reset" | "off";

/** `https://…` → `webcal://…`, which calendar apps open as a subscription. */
function webcalUrl(url: string): string {
  return url.replace(/^https?:/, "webcal:");
}

function googleCalendarUrl(url: string): string {
  return `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl(url))}`;
}

/**
 * The "Calendar subscription" card: a private iCal URL for the user's own
 * calendar. The URL is a secret the server only keeps hashed, so it's shown
 * once, right after it's created or reset; after that the card offers to
 * reset it or turn the feed off.
 */
export function CalendarFeedCard({ active }: { active: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Which confirmation the dialog shows; kept while it closes so its text doesn't flip.
  const [confirm, setConfirm] = useState<Confirm>("reset");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, start] = useTransition();

  const run = (action: () => Promise<void>) => {
    setError(null);
    setCopied(false);
    start(action);
  };

  const create = () =>
    run(async () => {
      const result = await createCalendarFeed();
      if (!result.ok) setError(result.message);
      else setUrl(result.url);
    });

  const reset = () =>
    run(async () => {
      const result = await resetCalendarFeed();
      if (!result.ok) setError(result.message);
      else setUrl(result.url);
      setConfirmOpen(false);
    });

  const turnOff = () =>
    run(async () => {
      const result = await turnOffCalendarFeed();
      if (!result.ok) setError(result.message);
      else setUrl(null);
      setConfirmOpen(false);
    });

  const ask = (which: Confirm) => {
    setError(null);
    setConfirm(which);
    setConfirmOpen(true);
  };

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setError("Couldn't copy. Select the link and copy it by hand.");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        Subscribe to your workouts in Google Calendar, Apple Calendar or Outlook, including the ones
        your trainer adds. Workout feedback and check-ins stay in the app.
      </p>

      {url && (
        <div className="flex flex-col gap-2" role="group" aria-label="Calendar link">
          <div className="flex gap-2">
            <Input
              readOnly
              value={url}
              aria-label="Calendar link"
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 font-mono text-xs"
            />
            <Button type="button" variant="outline" onClick={copy} className="shrink-0">
              {copied ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={googleCalendarUrl(url)}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              <ExternalLink data-icon="inline-start" />
              Add to Google Calendar
            </a>
            <a href={webcalUrl(url)} className={cn(buttonVariants({ variant: "outline" }))}>
              <CalendarPlus data-icon="inline-start" />
              Apple Calendar / Outlook
            </a>
          </div>
          <p className="text-muted-foreground text-xs">
            This link is shown only once, so copy it now. Anyone who has it can see your workouts:
            keep it private, and reset it if it leaks.
          </p>
        </div>
      )}

      {active && !url && (
        <p className="text-sm">
          Your calendar link is on. It was shown once, when you created it; reset it to get a new
          one.
        </p>
      )}

      {active ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => ask("reset")} disabled={pending}>
            <RotateCcw data-icon="inline-start" />
            Reset link
          </Button>
          <Button type="button" variant="destructive" onClick={() => ask("off")} disabled={pending}>
            <Power data-icon="inline-start" />
            Turn off
          </Button>
        </div>
      ) : (
        <Button type="button" onClick={create} disabled={pending} className="self-start">
          <CalendarPlus data-icon="inline-start" />
          {pending ? "Creating…" : "Create link"}
        </Button>
      )}

      {error && !confirmOpen && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "off" ? "Turn off your calendar link?" : "Reset your calendar link?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "off"
                ? "The current link stops working right away, and calendars subscribed to it stop updating. You can create a new link later."
                : "The current link stops working right away. You'll get a new one to subscribe to again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            {confirm === "off" ? (
              <AlertDialogAction variant="destructive" onClick={turnOff} disabled={pending}>
                {pending ? "Turning off…" : "Turn off"}
              </AlertDialogAction>
            ) : (
              <AlertDialogAction onClick={reset} disabled={pending}>
                {pending ? "Resetting…" : "Reset link"}
              </AlertDialogAction>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
