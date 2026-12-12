"use client";

import { useState, useTransition } from "react";
import { UserMinus } from "lucide-react";
import { endCoaching } from "@/app/app/settings/actions";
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

type Props = {
  relationshipId: string;
  /** The person on the other side, for the confirmation text and accessible name. */
  otherName: string;
  /** Who the signed-in user is in this relationship. */
  role: "trainer" | "student";
};

/** "End coaching" with a confirmation dialog. The page revalidates on success. */
export function EndCoachingButton({ relationshipId, otherName, role }: Props) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const confirm = () => {
    setError(null);
    start(async () => {
      const result = await endCoaching(relationshipId);
      if (!result.ok) setError(result.message);
      else setOpen(false);
    });
  };

  const consequence =
    role === "student"
      ? `${otherName} will no longer be your trainer. Your calendar and workouts stay as they are.`
      : `You will no longer be ${otherName}'s trainer. Their calendar and workouts stay as they are.`;

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={`End coaching with ${otherName}`}
      >
        <UserMinus data-icon="inline-start" />
        End coaching
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>End coaching with {otherName}?</AlertDialogTitle>
            <AlertDialogDescription>
              {consequence} Starting again needs a new invite link.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirm} disabled={pending}>
              {pending ? "Ending…" : "End coaching"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
