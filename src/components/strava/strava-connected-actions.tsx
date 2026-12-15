"use client";

import { useState, useTransition } from "react";
import { RefreshCw, Unlink } from "lucide-react";
import {
  disconnectStrava,
  syncStrava,
  type StravaActionResult,
} from "@/app/app/settings/strava-actions";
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

/** "Sync now" and "Disconnect" (with a confirmation) for a connected Strava account. */
export function StravaConnectedActions() {
  const [syncing, startSync] = useTransition();
  const [disconnecting, startDisconnect] = useTransition();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<StravaActionResult | null>(null);

  const sync = () => {
    setResult(null);
    startSync(async () => setResult(await syncStrava()));
  };

  const disconnect = () => {
    setResult(null);
    startDisconnect(async () => {
      const r = await disconnectStrava();
      if (r.ok) setOpen(false);
      else setResult(r);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={sync} disabled={syncing}>
          <RefreshCw data-icon="inline-start" className={syncing ? "animate-spin" : undefined} />
          {syncing ? "Syncing…" : "Sync now"}
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => setOpen(true)}
          disabled={syncing}
        >
          <Unlink data-icon="inline-start" />
          Disconnect
        </Button>
      </div>
      <p role="status" className="text-sm empty:hidden">
        {result?.ok === true && !syncing && result.message}
        {result?.ok === false && <span className="text-destructive">{result.message}</span>}
      </p>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect Strava?</AlertDialogTitle>
            <AlertDialogDescription>
              The app loses access to your Strava account, and every Strava activity stored here is
              deleted. Your activities on Strava stay as they are.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={disconnect} disabled={disconnecting}>
              {disconnecting ? "Disconnecting…" : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
